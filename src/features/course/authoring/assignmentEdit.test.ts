import {expect,it} from "vitest";
import {emptyCourseAuthoringDraft,UNASSIGNED_CHAPTER_ID} from "./courseAuthoringDraft";
import {classroomCourseRuntime} from "../classroom/courseCatalog";
import {activePracticeLinks,movePractice} from "./practiceLinks";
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
  const runtime=classroomCourseRuntime({title:"Course",chapters:["first","second","independent"].map(id=>({
    id,title:id,nodes:[{id:id==="first"?"p":id==="second"?"other":"practice",title:id,content:"",materials:[],tasks:[]}],
  }))},"group","c",1);
  runtime.assignments=[original];
  runtime.assignmentCoverages=[link,other];
  const draft=emptyCourseAuthoringDraft("c");
  draft.addedKnowledgeCandidates.push({id:"practice",title:"Independent",description:"",chapterId:runtime.chapters[2].id});
  const move={taskId:"task",pointId:"practice",required:true,confirmed:true} as const;
  expect(movePractice(runtime,draft,{...move,pointId:"p"})).toBeUndefined();
  expect(movePractice(runtime,{...draft,openChapterIds:[runtime.chapters[0].id]},move)).toBeUndefined();
  const temporary={...runtime,chapters:runtime.chapters.map(c=>({...c,id:UNASSIGNED_CHAPTER_ID})),
    lessons:runtime.lessons.map(l=>({...l,chapterId:UNASSIGNED_CHAPTER_ID}))};
  expect(movePractice(temporary,draft,move)).toBeUndefined();
  const moved=movePractice(runtime,draft,move)!;
  expect(moved.assignments).toEqual([{...original,pointPlacement:{nodeId:"practice",required:true}}]);
  expect(moved.assignmentCoverages).toEqual([]);
  expect(moved.practiceLinks).toEqual([{taskId:"task",pointId:"p"},{taskId:"task",pointId:"other"}]);
  expect(runtime.assignmentCoverages).toEqual([link,other]);
  const shared={...runtime.curriculumCoverages[0],lessonId:runtime.lessons[1].id,id:"other-chapter"};
  const edited={...runtime,assignments:moved.assignments,curriculumCoverages:[shared,...runtime.curriculumCoverages.slice(1)]};
  expect(activePracticeLinks(edited,moved.practiceLinks)).toEqual(moved.practiceLinks);
  expect(activePracticeLinks({...edited,assignments:[original]},moved.practiceLinks)).toEqual([]);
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
