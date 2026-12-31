import {expect,it} from "vitest";
import {operationGaps,releaseIssueMessage,validateReleasePlan,type Operation,type ReleasePlan} from "./dependencies";

function op(id:string,kind:Operation["kind"],after:string[]=[]):Operation {
  return {id,pointId:id[0],kind,after,required:true};
}
const port={field:"value",type:"text" as const,schemaVersion:"1"};
const plan:ReleasePlan={
  operations:[op("a/start","start"),op("a/out","produce",["a/start"]),op("a/submit","submit",["a/out"]),
    op("a/pass","pass",["a/submit"]),op("b/start","start"),op("b/run","run",["b/start"]),op("b/pass","pass",["b/run"])],
  prerequisites:[{source:"b/pass",target:"a/submit",hard:true}],
  outputs:[{...port,id:"out",operation:"a/out"}],
  inputs:[{...port,id:"in",operation:"b/run"}],
  bindings:[{output:"out",input:"in",required:true}],
};
it("allows producing before approval, including two practices at one point",()=>{
  expect(validateReleasePlan(plan)).toEqual([]);
  expect(validateReleasePlan({...plan,operations:plan.operations.map(op=>({...op,pointId:"same"}))})).toEqual([]);
  expect(validateReleasePlan({...plan,outputs:[{...plan.outputs[0],operation:"a/submit"}]})).toContain("unreachable:a/submit");
  expect(validateReleasePlan({...plan,outputs:[{...plan.outputs[0],operation:"b/run"}]})).toContain("unreachable:b/run");
});
it.each([[false,false],[false,true],[true,false],[true,true]])("separates prerequisite %s and binding %s",(before,binding)=>{
  const data={...plan,prerequisites:before?[{source:"a/pass",target:"b/run",hard:true}]:[],bindings:binding?plan.bindings:[]};
  expect(validateReleasePlan(data)).toEqual([]);
  const state=operationGaps(data,"b/run",new Set(["b/start"]),new Set());
  expect(state.prerequisites.length).toBe(Number(before));
  expect(state.missing.length).toBe(Number(binding));
  expect(state.allowed).toBe(!before&&!binding);
  expect(operationGaps(data,"b/start",new Set(),new Set()).allowed).toBe(true);
});
it("rejects stale ports, incompatible types and mandatory consumption of optional outputs",()=>{
  expect(validateReleasePlan({...plan,outputs:[]})).toContain("binding:in");
  expect(validateReleasePlan({...plan,inputs:[{...plan.inputs[0],type:"json"}]})).toContain("type:in");
  const optional={...plan,operations:plan.operations.map(op=>op.id==="a/out"?{...op,required:false}:op)};
  expect(validateReleasePlan(optional)).toContain("optional:out");
  expect(validateReleasePlan({...optional,bindings:[{...plan.bindings[0],allowSelf:true}]})).toEqual([]);
  expect(operationGaps({...plan,bindings:[{...plan.bindings[0],required:false}]},"b/run",new Set(["b/start"]),new Set()).allowed).toBe(true);
});

it("rejects a class course whose required submission depends on passing a later locked task",async()=>{
  const {releaseIssues}=await import("../classroom/courseRelease");
  const nodes=["a","b"].map(id=>({id,title:id,content:"",tasks:[{id,title:id,required:true}],materials:[]}));
  const course={title:"Course",chapters:[{id:"ch",title:"Chapter",nodes}]};
  const tasks=[{id:"a",prerequisites:["b"]},{id:"b",prerequisites:[]}];
  expect(releaseIssues(course,tasks)).toEqual([]);
  const relation={id:"edge",source:"a",target:"b"};
  expect(releaseIssues({...course,relations:[{...relation,strength:"soft"}]},tasks)).toEqual([]);
  expect(releaseIssues({...course,relations:[{...relation,strength:"hard"}]},tasks)).toContain("unreachable:start:b");
  expect(releaseIssues({...course,chapters:[{id:"ch",title:"Chapter",nodes:[]}]},[])).toContain("chapter:ch");
});

it("rejects a required prerequisite with only optional exercises or untracked text",async()=>{
  const {releaseIssues}=await import("../classroom/courseRelease");
  const source={id:"a",title:"A",content:"Text",tasks:[],materials:[]};
  const target={...source,id:"b",readingRequired:true};
  const check=(point:import("../classroom/courseMap").CourseMapNode)=>releaseIssues({title:"Course",
    chapters:[{id:"ch",title:"Chapter",nodes:[point,target]}],
    relations:[{id:"edge",source:"a",target:"b",strength:"hard"}]},[]);
  expect(check(source)).toContain("optional:complete:a");
  expect(check({...source,tasks:[{id:"extra",title:"Extra",required:false}]})).toContain("optional:complete:a");
  expect(check({...source,readingRequired:true})).toEqual([]);
  expect(check({...source,revisionId:"original"})).toContain("optional:complete:a");
  expect(check({...source,revisionId:"original",requiredBaseMicro:true})).toEqual([]);
  const supplement=(required:boolean)=>releaseIssues({title:"Course",
    chapters:[{id:"ch",title:"Chapter",nodes:[{...source,revisionId:"original"},target]}],
    relations:[{id:"edge",source:"a",target:"b",strength:"hard",condition:{kind:"completed"}}],
    courseMicro:[{id:"addition",revision:1,pointId:"a",required}]},[]);
  expect(supplement(true)).toEqual([]);
  expect(supplement(false)).toContain("optional:complete:a");
});

it("checks assessment reachability for new learners and keeps independent practice valid",async()=>{
  const {releaseIssues}=await import("../classroom/courseRelease");
  const task={id:"t",title:"Project",prerequisites:[],knowledge:[{id:"shared",title:"Shared point"}]};
  const point={id:"shared",title:"Shared point",revisionId:"v1",content:"Reading",materials:[]};
  const course=(practiceOnly:boolean)=>({title:"Course",chapters:["one","two"].map(id=>({id,title:id,
    nodes:[{...point,tasks:[{id:task.id,title:task.title,practiceOnly,required:true}]}]}))});
  const issues=releaseIssues(course(false),[task],new Set());
  expect(issues).toEqual(['learning:["t","shared"]']);
  expect(releaseIssueMessage(issues,[task])).toMatch(/Project.*Shared point.*必学小练习.*外部.*独立实践/);
  expect(releaseIssues(course(false),[task],new Set([point.id]))).toEqual([]);
  expect(releaseIssues(course(true),[task],new Set())).toEqual([]);
});

it("counts new access per class and rejects bare attachments as standalone learning",async()=>{
  const {newPointAudience,releaseContent}=await import("../classroom/courseRelease");
  const node={id:"n",title:"Point",content:" ",tasks:[],materials:[{id:"m",title:"File",content:"Attachment"}]};
  const input={points:[node,node],counts:[{classId:"one",pointId:"n",visible:1}]};
  expect(newPointAudience(input,"one",1)).toEqual([]);
  expect(newPointAudience(input,"one",3)).toMatchObject([{count:2}]);
  expect(newPointAudience(input,"two",3)).toMatchObject([{count:3}]);
  const check=(nodes:import("../classroom/courseMap").CourseMapNode[])=>releaseContent(
    {title:"Course",chapters:[{id:"ch",title:"Chapter",nodes}]},new Set(["n"]));
  expect(check([node])).toEqual({canPublishReading:false,emptyPoints:["Point"]});
  expect(check([node,{...node,id:"read",content:"Text"}])).toEqual({canPublishReading:true,emptyPoints:["Point"]});
  expect(check([{...node,revisionId:"pinned"}])).toEqual({canPublishReading:true,emptyPoints:[]});
  expect(check([{...node,tasks:[{id:"t",title:"Task"}]}])).toEqual({canPublishReading:false,emptyPoints:[]});
});

it("A36 resolves an OR within each required input without bypassing other inputs or hard prerequisites",()=>{
  const alternate={...plan.outputs[0],id:"choice",operation:"a/start"};
  const cyclic={...plan.outputs[0],operation:"a/submit"};
  const binding={...plan.bindings[0],alternatives:["choice"]};
  const choices={...plan,outputs:[cyclic,alternate],bindings:[binding]};
  expect(validateReleasePlan(choices)).toEqual([]);
  expect(validateReleasePlan({...choices,outputs:[cyclic,{...alternate,operation:"b/pass"}]})).toContain("unreachable:b/run");
  expect(validateReleasePlan({...choices,outputs:[cyclic,{...alternate,type:"json"}]})).toContain("type:in");
  expect(validateReleasePlan({...choices,inputs:[{...plan.inputs[0],type:"workflow"}],
    bindings:[{...binding,allowSelf:true}]})).toContain("workflow:in");
});
