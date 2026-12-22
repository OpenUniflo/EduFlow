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
