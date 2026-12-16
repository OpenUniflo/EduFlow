import {expect,it} from "vitest";
import {createWorkflowV2,createNodeV2,stateBinding} from "../domain/v2/factory";
import {connectDispatch,dispatchSource} from "../domain/v2/dispatchBinding";
import {dynamicPolicy,runPlan} from "./runConsent";
import type {BrowserToolConnection} from "./browserToolTypes";
function setup(){
  const graph=createWorkflowV2();
  const model=createNodeV2("core.llm","plan");
  const dispatch=createNodeV2("core.tool_dispatch","execute");
  const ref="browser:a:2:lookup";
  model.config.allowedToolRefs=[ref];
  dispatch.config.allowedToolRefs=[ref];
  graph.nodes=[model,dispatch];
  graph.transitions=[{id:"link",from:model.id,to:dispatch.id,outlet:"next"}];
  const c:BrowserToolConnection={id:"a",url:"https://example.org/mcp",kind:"mcp",title:"Demo",auth:"none",transport:"direct",method:"POST",version:2,
    tools:[{name:"lookup",ref,inputSchema:{type:"object"},contractDigest:"abc"}]};
  const request={ref,digest:"abc",input:{},dynamic:true};
  return {model,dispatch,graph,c,request};
}
it("connects only an unconfigured batch, without granting execution or mutating old graphs",()=>{
  const {model,dispatch,graph}=setup();
  dispatch.config.allowedToolRefs=[];
  expect(dispatchSource(graph,dispatch)).toBeUndefined();
  const next=connectDispatch(graph,dispatch.id);
  expect(dispatchSource(next,next.nodes[1])?.id).toBe(model.id);
  expect(next.nodes[1].config.allowedToolRefs).toEqual([]);
  expect(model.writes.pendingCalls).toBeUndefined();
  dispatch.inputs.toolCalls=stateBinding("/custom");
  expect(connectDispatch(graph,dispatch.id)).toBe(graph);
});
it("uses fresh fields for additional models",()=>{
  const {graph,dispatch}=setup();
  const other=createNodeV2("core.llm","other");
  other.writes={pendingCalls:"/toolCalls"};
  graph.transitions.push({id:"prior",from:other.id,to:graph.nodes[0].id,outlet:"next"});
  const next=connectDispatch({...graph,nodes:[...graph.nodes,other]},dispatch.id,true);
  expect(next.nodes[1].inputs.toolCalls).toEqual(stateBinding("/pendingCalls2"));
});
it("binds runtime consent to the account, connection, contract, file policy and read declaration",()=>{
  const {graph,c,request}=setup();
  const approval=()=>runPlan([graph],{},{},[c],"alice").approved;
  expect(dynamicPolicy(approval(),"alice",c,request)).toBe("confirm");
  c.tools[0].declaredReadOnly=true;
  const grant=approval();
  expect(dynamicPolicy(grant,"alice",c,request)).toBe("read");
  expect(()=>dynamicPolicy(grant,"bob",c,request)).toThrow();
  for (const switched of [{...c,version:3},{...c,url:c.url+"/v2"}]) expect(()=>dynamicPolicy(grant,"alice",switched,request)).toThrow();
  expect(()=>dynamicPolicy(grant,"alice",c,{...request,digest:"changed"})).toThrow();
  expect(()=>dynamicPolicy(grant,"alice",c,{...request,fileModes:{x:"binary"}})).toThrow();
  c.tools[0].declaredDestructive=true;
  expect(()=>dynamicPolicy(grant,"alice",c,request)).toThrow();
  expect(approval).toThrow();
});
