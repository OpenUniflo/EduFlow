import {releaseIssueMessage} from "./dependencies";
import {expect,it} from "vitest";
import {releaseIssues} from "../classroom/courseRelease";
import type {OutputContract} from "./outputContract";

const outputs:OutputContract["outputs"]=[{id:"note",name:"Notes",field:"answer",type:"text"}];
const references=[{taskId:"a",outputId:"note",input:"answer",required:true}];
const source={id:"a",mode:"instruction" as const,prerequisites:[],outputContract:{outputs,references:[]}};
const target={id:"b",mode:"instruction" as const,prerequisites:[],outputContract:{outputs:[],references}};
const course=(required=true)=>({title:"Course",chapters:[{id:"ch",title:"Chapter",nodes:[
  {id:"point",title:"Point",content:"",materials:[],tasks:[{id:"a",title:"A",required},{id:"b",title:"B",required:true}]}
]}]});
it("allows distinct tasks at the same point to share outputs without a completion prerequisite",()=>{
  expect(releaseIssues(course(),[source,target])).toEqual([]);
  expect(releaseIssues(course(false),[source,target])).toContain('optional:["a","note"]');
  expect(releaseIssues(course(false),[source,{...target,outputContract:{outputs:[],references:[{...references[0],required:false}]}}])).toEqual([]);
  expect(releaseIssues(course(),[{...source,prerequisites:["b"]},target])).toContain("unreachable:run:b");
});
it("rejects dangling, recursive and ambiguous input bindings",()=>{
  expect(releaseIssues(course(),[target])).toContain('input:["b","answer"]');
  expect(releaseIssues(course(),[{...source,outputContract:{outputs,references}}])).toContain('input:["a","answer"]');
  expect(releaseIssues(course(),[source,{...target,outputContract:{outputs:[],references:[...references,...references]}}])).toContain('binding:["b","answer"]');
});
it("binds only declared fields of the pinned schema and ignores their presentation labels",()=>{
  const producer={...source,mode:"workflow" as const,outputSchema:{properties:{answer:{type:"string",title:"Original"}}}};
  const consumer={...target,mode:"workflow" as const,inputSchema:{properties:{answer:{type:"string",title:"New label"}}}};
  expect(releaseIssues(course(),[producer,consumer])).toEqual([]);
  expect(releaseIssues(course(),[producer,{...consumer,inputSchema:{properties:{answer:{type:"string",maxLength:42}}}}])).toContain('type:["b","answer"]');
  expect(releaseIssues(course(),[producer,{...consumer,inputSchema:{}}])).toContain('input:["b","answer"]');
  expect(releaseIssues(course(),[{...producer,outputSchema:{}},consumer])).toContain('output:["a","note"]');
});

it("distinguishes optional sources, broken links and deadlocks without printing internal identifiers",()=>{
  const tasks=[{...source,title:"Source practice"},target];
  const message=releaseIssueMessage(releaseIssues(course(false),tasks),tasks);
  expect(message).toMatch(/选做任务“Source practice”.*取消“必须引用此成果”/);
  expect(releaseIssueMessage(releaseIssues(course(),[target]),[target])).toContain("输入字段");
  expect(releaseIssueMessage(releaseIssues(course(),[{...source,prerequisites:["b"]},target]),tasks)).toContain("互相等待");
  expect(releaseIssueMessage(["optional:complete:private-id"],tasks)).toContain("前置学习点");
  expect(releaseIssueMessage(['optional:["private-id","other"]'],tasks)).not.toContain("private-id");
  expect(releaseIssueMessage([],tasks)).toBeUndefined();
});

it("A36 authorizes one compatible alternative while checking each advertised port",()=>{
  const map=course(false);
  map.chapters[0].nodes[0].tasks.push({id:"second",title:"Second",required:true});
  const consumer={...target,outputContract:{outputs:[],references:[{...references[0],alternatives:[{taskId:"second",outputId:"note"}]}]}};
  const second={...source,id:"second"};
  expect(releaseIssues(map,[source,second,consumer])).toEqual([]);
  expect(releaseIssues(map,[source,consumer])).toContain('binding:["b","answer"]');
  expect(releaseIssues(map,[source,second,target])).toContain('optional:["a","note"]');
  expect(releaseIssues(map,[source,second,{...target,outputContract:{outputs:[],references:[{...references[0],allowSelf:true}]}}])).toEqual([]);
  expect(releaseIssues(map,[source,second,{...consumer,outputContract:{outputs:[],references:[
    {...references[0],alternatives:[{taskId:"a",outputId:"note"}]}]}}])).toContain('binding:["b","answer"]');
});

it("A73 limits learner-provided values to the explicitly authorized field, type and delivery",async()=>{
  const {selfInputSnapshot}=await import("./outputSnapshot");
  const {matchesSource}=await import("./outputContract");
  const link={...references[0],allowSelf:true};
  const candidate={...target,outputContract:{outputs:[],references:[link]}} as unknown as Parameters<typeof selfInputSnapshot>[0];
  const text={type:"text",value:"My input",generatedAt:new Date(0).toISOString()};
  expect(selfInputSnapshot(candidate,"answer",text)).toEqual(text);
  for(const body of [{...text,value:""},{...text,value:"https://user:pass@example.com"},
    {...text,type:"workflow"},{...text,type:"json",value:{}},{...text,caseId:"a"}])
    expect(()=>selfInputSnapshot(candidate,"answer",body)).toThrow();
  const snapshot={task_id:"b",output_id:"@input/answer",delivery_id:"authorized"};
  expect(matchesSource(link,snapshot,"authorized")).toBe(true);
  expect(matchesSource(link,snapshot,"other")).toBe(false);
  expect(matchesSource(references[0],snapshot,"authorized")).toBe(false);
  expect(matchesSource({...link,input:"workflow"},{...snapshot,output_id:"@input/workflow"},"authorized")).toBe(false);
});
