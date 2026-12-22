import {expect,it} from "vitest";
import {emptyCourseAuthoringDraft} from "./courseAuthoringDraft";
import {classroomCourseRuntime} from "../classroom/courseCatalog";
import {planPointRemoval,planCoursePointRemoval} from "./pointRemoval";
import type {ClassCourseMap} from "../classroom/courseMap";

const map:ClassCourseMap={title:"Sample",chapters:[{id:"chapter",title:"Chapter",nodes:[
  {id:"a",title:"A",content:"",materials:[{id:"m",title:"Article",content:"Text"}],tasks:[
    {id:"task",title:"Practice",practiceOnly:true},{id:"shared",title:"Shared"}]},
  {id:"b",title:"B",content:"",materials:[],tasks:[{id:"shared",title:"Shared"},{id:"next",title:"Next"}]},
]}]};
it("previews affected uses, retains work definitions and unlinks only the selected placement",()=>{
  const state=emptyCourseAuthoringDraft("course");
  state.addedKnowledgeCandidates=[{id:"a",chapterId:"chapter",title:"A",description:"A"}];
  state.addedLinks=[{nodeId:"a",materialId:"m"}];
  state.knowledgeOrder=["a","b"];
  state.readingSeconds={a:60,b:120};
  state.requiredReadings=["a","b"];
  const runtime=classroomCourseRuntime(map,"room","course",1);
  runtime.assignments[2].outputContract={outputs:[],references:[{taskId:"task",outputId:"o",input:"x",required:true}]};
  const {draft,consumers}=planPointRemoval(state,runtime,map,"a");
  expect(consumers.map(t=>t.id)).toEqual(["next"]);
  expect(draft.addedLinks).toEqual([]);
  expect(draft.readingSeconds).toEqual({b:120});
  expect(draft.requiredReadings).toEqual(["b"]);
  expect(draft.assignments).toHaveLength(3);
  expect(draft.assignments?.[0].pointPlacement).toBeUndefined();
  expect(draft.assignmentCoverages?.filter(c=>c.assignmentId==="shared").map(c=>c.nodeId)).toEqual(["b"]);
  expect(state.addedKnowledgeCandidates).toHaveLength(1);
  expect(runtime.assignments[0].pointPlacement?.nodeId).toBe("a");
  expect(()=>planPointRemoval(draft,runtime,map,"a")).toThrow();
});

it("checks all lesson placements of an existing platform point and keeps other task links",()=>{
  const state=emptyCourseAuthoringDraft("course");
  const runtime=classroomCourseRuntime(map,"room","course",1);
  const first=runtime.curriculumCoverages.find(c=>c.nodeId==="a")!;
  runtime.curriculumCoverages.push({...first,id:"another",lessonId:"second"});
  const {draft,details}=planCoursePointRemoval(state,runtime,"a","A",[{source:"a",target:"b"}]);
  expect(details.join("\n")).toContain("2 个课时");
  expect(details.join("\n")).toContain("学习前置关系 1 条");
  expect(details.join("\n")).toContain("Practice · 将转为未安排的草稿");
  expect(draft.removedKnowledgeNodeIds).toEqual(["a"]);
  expect(draft.assignmentCoverages?.filter(c=>c.assignmentId==="shared")).toHaveLength(1);
  expect(draft.assignments?.find(a=>a.id==="task")?.pointPlacement).toBeUndefined();
  expect(()=>planCoursePointRemoval(draft,runtime,"a","A",[])).toThrow();
  expect(()=>planCoursePointRemoval(state,runtime,"missing","A",[])).toThrow();
});
