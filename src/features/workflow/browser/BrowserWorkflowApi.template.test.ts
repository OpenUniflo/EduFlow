import {beforeEach,it,expect,vi} from "vitest";
import {BrowserWorkflowApi} from "./BrowserWorkflowApi";
import {createWorkflowV2,createNodeV2} from "../domain/v2/factory";
import {templateDocuments} from "../domain/v2/templateResources";
import type {WorkflowTemplateDetail} from "../domain/v2/types";

const mocks=vi.hoisted(()=>({account:"learner",request:vi.fn(),records:new Map<string,unknown>()}));
vi.mock("@/shared/api/supabaseClient",()=>({
  supabaseClient:{auth:{getSession:async()=>({data:{session:{user:{id:mocks.account}}}})}},
}));
vi.mock("@/shared/api/apiClient",async original=>({
  ...await original<typeof import("@/shared/api/apiClient")>(),apiRequest:mocks.request,
}));
vi.mock("@/shared/browser/accountStore",()=>({
  readAccountData:async(id:string,key:string)=>mocks.records.get(id+":"+key),
  updateAccountData:async(id:string,key:string,change:(current:unknown)=>unknown)=>{
    const next=change(mocks.records.get(id+":"+key));
    mocks.records.set(id+":"+key,next);
    return next;
  },
}));
function part(id:string,revision:number,child?:string) {
  const definition={...createWorkflowV2(id),workflowId:id,revision};
  if(child){
    definition.nodes.splice(1,0,{...createNodeV2("core.subgraph","call"),label:"Call",
      config:{workflowRef:{workflowId:child,revision:revision-1},environmentRef:"source"}});
    definition.transitions=[{id:"in",from:"start",to:"call",outlet:"next"},{id:"out",from:"call",to:"end",outlet:"next"}];
  }
  return {definition};
}
function fixture():WorkflowTemplateDetail{
  return {workflowId:"course-template",purpose:"course",name:"Sample",description:"",...part("original",6,"child"),
    components:[part("grandchild",4),part("child",5,"grandchild")],package:{componentCount:2,requirements:[],variables:[]}};
}
beforeEach(()=>{
  mocks.records.clear();mocks.account="learner";mocks.request.mockReset().mockResolvedValue(fixture());
});
it("creates and reopens a complete local course work under the template ID in one transaction",async()=>{
  const api=new BrowserWorkflowApi();
  const detail=fixture();
  expect(templateDocuments(detail).children.map(c=>c.definition.revision)).toEqual([4,5]);
  expect(mocks.records.size).toBe(0);
  expect((await api.tools()).environment?.environmentRef).toBe("browser");
  const {workflowId}=await api.useTemplate(detail.workflowId,{name:"My copy",creationId:"ignored"});
  expect(workflowId).toBe(detail.workflowId);
  const {document,references}=await api.taskDefinition(workflowId);
  expect(document.definition.name).toBe("My copy");
  expect(references).toHaveLength(2);
  for(const doc of [document,...await Promise.all(references.map(d=>api.get(d.workflowId)))]){
    expect(doc.definition.revision).toBe(1);
    expect(doc.editor).toMatchObject({workflowId:doc.definition.workflowId,definitionRevision:1,editorRevision:1});
    const node=doc.definition.nodes.find(n=>n.id==="call");
    if(node)expect(node.config).toMatchObject({environmentRef:"browser",workflowRef:{
      revision:1,workflowId:references.find(d=>d.name===(doc===document?"child":"grandchild"))!.workflowId,
    }});
  }
  expect((await api.packageSource(document,true,"pinned")).children).toHaveLength(2);
  await api.useTemplate(detail.workflowId,{name:"Do not overwrite"});
  expect((await api.get(workflowId)).definition.name).toBe("My copy");
  const other=await api.useTemplate(detail.workflowId,{fresh:true,creationId:"separate"});
  expect(other.workflowId).toBe("separate");
  expect((await api.taskDefinition(other.workflowId)).references.every(d=>!references.some(r=>r.workflowId===d.workflowId))).toBe(true);
});
it("rejects missing nested versions or unavailable component resources without creating a partial copy",async()=>{
  const api=new BrowserWorkflowApi(),detail=fixture();
  detail.components![0].definition.revision++;
  mocks.request.mockResolvedValueOnce(detail);
  await expect(api.useTemplate(detail.workflowId)).rejects.toThrow(/固定子流程/);
  const unbound=fixture();
  unbound.package!.requirements.push({componentId:JSON.stringify(["child",5]),nodeId:"call",field:"toolRef",
    reference:"missing",componentName:"child",label:"Sample"});
  mocks.request.mockResolvedValueOnce(unbound);
  await expect(api.useTemplate(detail.workflowId)).rejects.toThrow(/执行资源/);
  expect(mocks.records.size).toBe(0);
});
it("resolves selected model capabilities on the exact child version",async()=>{
  const api=new BrowserWorkflowApi(),detail=fixture();
  const child=detail.components![0].definition;
  const node=createNodeV2("core.llm","ask");
  node.config.providerRef="original";
  node.config.modelRef="original-model";
  child.nodes.splice(1,0,node);
  child.transitions=[{id:"in",from:"start",to:"ask",outlet:"next"},{id:"out",from:"ask",to:"end",outlet:"next"}];
  const componentId=JSON.stringify([child.workflowId,child.revision]);
  detail.package!.requirements.push({componentId,nodeId:"ask",field:"providerRef",reference:"original",modelRef:"original-model",
    componentName:"grandchild",label:"Sample"});
  mocks.request.mockResolvedValueOnce(detail);
  const env=(await api.environments()).items[0];
  vi.spyOn(api,"tools").mockResolvedValue({items:[],environment:{...env,providers:[{ref:"mine",name:"Sample",modelRefs:["local"]}]}});
  await api.useTemplate(detail.workflowId,{environmentRef:"browser",bindings:[
    {componentId,nodeId:"ask",field:"providerRef",graphPath:[],reference:"mine",modelRef:"local"},
  ]});
  const {references}=await api.taskDefinition(detail.workflowId);
  const bound=references.find(r=>r.name==="grandchild")!.nodes.find(n=>n.id==="ask");
  expect(bound?.config).toMatchObject({providerRef:"mine",modelRef:"local"});
  expect(node.config.providerRef).toBe("original");
});
