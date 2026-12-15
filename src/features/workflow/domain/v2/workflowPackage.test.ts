import { expect,it } from "vitest";
import { createEditorV2, createNodeV2, createWorkflowV2 } from "./factory";
import { packageNeeds, portablePackage, readPackage, bindPackage, packOptions, type WorkflowPackage } from "./workflowPackage";
import type { WorkflowEnvironment, WorkflowTool } from "./types";
function doc(workflowId:string,revision=4){
  const definition={...createWorkflowV2(),workflowId,revision};
  return {definition,editor:createEditorV2(definition)};
}
function ref(id:string,workflowId:string,revision:number){
  return {...createNodeV2("core.subgraph",id),config:{workflowRef:{workflowId,revision},environmentRef:"browser"}};
}
function sample():WorkflowPackage{
  const root=doc("private-root"),child=doc("private-child"),older=doc("private-child",3);
  root.definition.nodes.push(ref("a","private-child",4),ref("b","private-child",3),ref("c","private-child",4));
  for(const d of [root,child]){
    const n=createNodeV2("core.llm","ask");
    Object.assign(n.config,{providerRef:"private-id",modelRef:"private-model",allowedToolRefs:["private-tool"]});
    d.definition.nodes.push(n);
  }
  return {format:"eduflow.workflow",version:1,root,children:[child,older]};
}
it("projects transferable fields and preserves shared and different pinned versions",()=>{
  const input=sample();
  Object.assign(input.root,{runs:[1],ownerId:"private-id"});
  const pack=portablePackage(input);
  expect(JSON.stringify(pack)).not.toContain("private-");
  expect(pack.root.definition.nodes.slice(2,5).map(n=>n.config.workflowRef)).toEqual([1,2,1].map(i=>({workflowId:"component-"+i,revision:1})));
  expect(pack.children).toHaveLength(2);
  expect(input.root.definition.workflowId).toBe("private-root");
  expect(portablePackage(pack)).toEqual(pack);
  expect(packageNeeds(pack).map(g=>g.uses.length)).toEqual([2,2]);
});
it("rebinds all shared uses and refuses a stale choice",()=>{
  const pack=portablePackage(sample());
  const env={providers:[{ref:"my",name:"mine",modelRefs:["new"]}]} as WorkflowEnvironment;
  const [model,tool]=packageNeeds(pack);
  const choices={[model.key]:packOptions(model,env,[])[0]};
  expect(()=>bindPackage(pack,choices,undefined,[])).toThrow(/资源/);
  const next=bindPackage(pack,choices,env,[]);
  expect(packageNeeds(next).map(g=>g.key)).toEqual([tool.key]);
  for(const doc of [next.root,next.children[0]])expect(doc.definition.nodes.find(n=>n.id==="ask")?.config.providerRef).toBe("my");
});
it("accepts old single-work JSON, checks content, edges, versions and fixed dependencies",()=>{
  const legacy=doc("old");
  expect(readPackage(JSON.stringify(legacy)).root.editor.nodes).toEqual(legacy.editor.nodes);
  expect(()=>readPackage("{")).toThrow();
  expect(()=>portablePackage({...sample(),version:2})).toThrow();
  expect(()=>portablePackage(sample().root)).toThrow(/子流程/);
  const bad=sample();bad.children[0].definition.nodes.push(ref("cycle","private-root",4));
  expect(()=>portablePackage(bad)).toThrow(/循环/);
  const broken=sample();broken.root.definition.transitions[0].to="missing";
  expect(()=>portablePackage(broken)).toThrow(/连线/);
  legacy.definition.nodes.push(createNodeV2("unknown","other"));
  expect(()=>portablePackage(legacy)).toThrow(/不受支持/);
});
it("rejects file values, mismatched tool contracts, and malformed layouts",()=>{
  const source=doc("test");
  source.definition.state.initial={file:{kind:"workflow-file",name:"sample",id:"file",size:1,mime:"text/plain",sha256:"00"}};
  expect(()=>portablePackage(source)).toThrow(/个人文件/);
  source.definition.state.initial={};
  const tool=createNodeV2("core.tool","t");tool.config={toolRef:"a",contractDigest:"original"};
  source.definition.nodes.push(tool);
  const [need]=packageNeeds(portablePackage(source));
  expect(packOptions(need,undefined,[{ref:"a",name:"a",contractDigest:"changed",inputSchema:{}} as WorkflowTool])).toEqual([]);
  source.editor.nodes.start.x=Infinity;
  expect(()=>portablePackage(source)).toThrow();
});
it.each(["/Users/example/course.txt","file:///tmp/report.pdf","http://127.0.0.1:80","https://private.local/api","https://example.com/?signature=example","https://user:pass@example.org"])("rejects a private location before preview %s",value=>{
  const source=doc("address");
  source.definition.description=value;
  expect(()=>portablePackage(source)).toThrow(/本机|私有地址/);
});

it("rebinds across transports only for a matching public service, operation, schema and permissions",()=>{
  const root=doc("root");
  const node=createNodeV2("core.tool","search");
  node.config={toolRef:"old",contractDigest:"old-version"};
  root.definition.nodes.push(node);
  const hint={node:node.id,kind:"mcp",method:"POST",name:"Search",operation:"search",auth:"none",
    url:"https://example.org/mcp",signature:"a".repeat(64),readOnly:true,destructive:false} as const;
  const pack=portablePackage({format:"eduflow.workflow",version:2,root:{...root,resourceHints:[hint]},children:[]});
  const [need]=packageNeeds(readPackage(JSON.stringify(pack)));
  const tool={ref:"new",name:"Search",contractDigest:"new-version",inputSchema:{},portable:hint};
  const [choice]=packOptions(need,undefined,[tool]);
  expect(choice?.digest).toBe("new-version");
  for(const changed of [{operation:"delete"},{signature:"b".repeat(64)},{readOnly:false},{destructive:true},{url:"https://example.net/mcp"}]){
    expect(packOptions(need,undefined,[{...tool,portable:{...hint,...changed}}])).toEqual([]);
  }
  for(const changed of [{node:"missing"},{url:"https://example.org/mcp?token=secret"},{url:"http://127.0.0.1"},{headers:{}}]){
    expect(()=>portablePackage({...pack,root:{...pack.root,resourceHints:[{...hint,...changed}]}})).toThrow();
  }
});
