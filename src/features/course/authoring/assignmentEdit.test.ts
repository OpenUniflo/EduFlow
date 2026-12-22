import {expect,it} from "vitest";
import {applyAssignmentEdit,linkAssignment,planAssignmentUnlink} from "./assignmentEdit";
import type {CourseAssignment,AssignmentCoverage} from "../types";

const original:CourseAssignment={id:"task",courseId:"c",mode:"instruction",order:0,acceptanceCriteria:[],
  title:"Practice",description:"Sample",requirements:[],expectedOutput:"Text",completionCriterion:"accepted",
  outputContract:{outputs:[{id:"out",name:"Answer",field:"answer",type:"text"}],references:[]}};
const link:AssignmentCoverage={assignmentId:"task",id:"kept",nodeId:"p",role:"practice",required:true};
const other={...link,id:"second",nodeId:"other"};
const patch={...original,title:"Edited",completionCriterion:undefined,outputContract:undefined};
const position={...link,id:"new",required:false};
it("keeps the existing coverage ID and fields not exposed by the inline studio",()=>{
  const next=applyAssignmentEdit([original],[link,other],patch,position,true,false);
  expect(next.assignments).toEqual([{...original,title:"Edited"}]);
  expect(next.coverages).toEqual([{...link,required:false},other]);
  expect(link.required).toBe(true);
  expect(applyAssignmentEdit([original],[link],patch,position,true,true).assignments[0].outputContract).toBeUndefined();
});
it("does not silently unlink a second point or restore a removed task",()=>{
  const solo={...patch,pointPlacement:{nodeId:"p",required:false}};
  expect(()=>applyAssignmentEdit([original],[link,other],solo,position,true,true)).toThrow();
  expect(()=>applyAssignmentEdit([],[],patch,position,true,true)).toThrow();
  expect(()=>applyAssignmentEdit([original],[other],patch,position,true,true)).toThrow();
  expect(applyAssignmentEdit([original],[link],solo,position,true,true).coverages).toEqual([]);
  expect(applyAssignmentEdit([solo],[],patch,position,true,true).coverages).toEqual([position]);
});

it("warns about affected consumers only when removing the final position",()=>{
  const consumer={...original,id:"use",title:"Use answer",outputContract:{outputs:[],references:[
    {taskId:"task",outputId:"out",input:"field",required:true}
  ]}};
  const tasks=[original,consumer];
  const first=planAssignmentUnlink(tasks,[link,other],[],"task","p")!;
  expect(first.message).not.toContain("Use answer");
  expect(first.coverages).toEqual([other]);
  const last=planAssignmentUnlink(tasks,first.coverages,[],"task","other")!;
  expect(last.message).toContain("Use answer");
  expect(last.assignments).toEqual(tasks);
  expect(planAssignmentUnlink(tasks,[],[],"task","other")).toBeUndefined();
  const next=linkAssignment([],original,"p","new");
  expect(next).toEqual([{...link,id:"new",role:"assess"}]);
  expect(linkAssignment(next,original,"p","twice")).toBe(next);
  const solo={...original,pointPlacement:{nodeId:"p",required:true}};
  expect(linkAssignment([],solo,"other","twice")).toEqual([]);
  expect(planAssignmentUnlink([solo],[],[],"task","p")?.assignments[0].pointPlacement).toBeUndefined();
});
