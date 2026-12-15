import {afterEach,expect,it,vi} from "vitest";
import {createNodeV2,createWorkflowV2} from "../domain/v2/factory";
import type {BrowserToolConnection} from "./browserToolTypes";
import {composeJson,requestKeys} from "./jsonSlots";
import {coveredTool,runPlan} from "./runConsent";
import {checkHttpBindings,clearBrowserToolCredentials,configureHttp,httpState,sendHttp} from "./browserTools";
import {browserWorkflowFetch} from "./browserWorkflowTransport";
vi.mock("./browserWorkflowTransport",()=>({browserWorkflowFetch:vi.fn()}));
const ref="browser:api:1:http";
const c:BrowserToolConnection={id:"api",version:1,title:"Example",method:"POST",auth:"bearer",transport:"direct",kind:"http",url:"https://example.org/test",
  tools:[{ref,name:"Upload",contractDigest:"abc",inputSchema:{type:"object"}}]};
const file={kind:"workflow-file" as const,id:"original",sha256:"9".repeat(64),size:2,name:"a.txt",mime:"text/plain"};
function sample(){
  const def=createWorkflowV2("测试");
  const node=createNodeV2("core.tool","post");
  node.config={toolRef:ref,contractDigest:"abc",jsonSlots:{id:"/body/0/ref"}};
  node.inputs={id:{source:"state",pointer:"/id",onMissing:{mode:"error"}},body:{source:"literal",value:[{ref:null}]}};
  def.nodes=[node];
  return {node,def};
}
afterEach(()=>{clearBrowserToolCredentials();vi.resetAllMocks()});
it("assembles nested fields independently without mutating the shared request template",()=>{
  const {node}=sample();
  expect(requestKeys(node)).toEqual(["body"]);
  for(const id of ["a","b"])expect(composeJson(node,{id,body:[{ref:null}]})).toEqual({body:[{ref:id}]});
  expect(composeJson(node)).toEqual({body:[{ref:null}]});
  for(const path of ["/body/0/__proto__","/body/0/missing","/body/1/ref","/id"]){
    node.config.jsonSlots={id:path};
    expect(()=>composeJson(node)).toThrow();
  }
});
it("restricts repeat approval to declared sends and files in the launch snapshot",()=>{
  const {def}=sample();
  const {approved}=runPlan([def],file,{},[c],"test");
  const req={ref,digest:"abc",input:{body:["page 1"]},contextFiles:[file]};
  expect(coveredTool(approved,c,req)).toBe(true);
  expect(coveredTool(approved,c,{...req,input:{body:["page 2"]}})).toBe(true);
  expect(coveredTool(approved,c,{...req,dynamic:true})).toBe(false);
  expect(coveredTool(approved,c,{...req,digest:"changed"})).toBe(false);
  expect(coveredTool(approved,c,{...req,input:{body:[],other:""}})).toBe(false);
  expect(coveredTool(approved,c,{...req,contextFiles:[{...file,id:"replaced"}]})).toBe(false);
  expect(coveredTool(approved,{...c,url:c.url+"/other"},req)).toBe(false);
  expect(coveredTool({...approved,expires:1},c,req)).toBe(false);
});
it("blocks missing or rejected credentials but permits initial verification and retry after a bad payload",async()=>{
  const {def}=sample(),check=()=>checkHttpBindings("owner",[def],[c]);
  expect(check).toThrow();
  configureHttp("owner",c,"sample");
  expect(httpState("owner",c)).toBe("待验证");
  expect(httpState("other",c)).toBe("待配置");
  expect(check).not.toThrow();
  const send=(status:number)=>{
    vi.mocked(browserWorkflowFetch).mockResolvedValueOnce(new Response("{}",{status}));
    return sendHttp("owner",c,{},new AbortController().signal);
  };
  await expect(send(400)).rejects.toThrow();
  expect(check).not.toThrow();
  await send(200);
  expect(httpState("owner",c)).toBe("可用");
  await expect(send(401)).rejects.toThrow();
  expect(check).toThrow();
  clearBrowserToolCredentials();
  expect(httpState("owner",c)).toBe("待配置");
});

import {rowCheck} from "./rowCheck";
it("returns one row per input in input order and never accepts missing, extra or duplicate IDs",()=>{
  const rule={source:"raw",field:"items",key:"id",target:"results"};
  const items=[{id:"b"},{id:"a"}];
  const check=rowCheck(rule,{raw:JSON.stringify({items})},["results"])!;
  expect(check.align({results:[...items].reverse()})).toEqual({results:items});
  const required=rowCheck({...rule,required:"answer, reason"},{raw:{items}},["results"])!;
  expect(required.align({results:items.map(row=>({...row,answer:"yes",reason:"  "}))})).toBeUndefined();
  expect(required.align({results:items.map(row=>({...row,answer:"yes",reason:"valid"}))})).toBeDefined();
  expect(check.align({results:items.slice(1)})).toBeUndefined();
  expect(check.align({results:[items[0],items[0]]})).toBeUndefined();
  expect(check.align({results:[...items,items[1]]})).toBeUndefined();
  expect(()=>rowCheck(rule,{raw:{items:[items[0],items[0]]}},["results"])).toThrow();
});
