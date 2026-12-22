import { expect, it } from "vitest";
import { classroomCourseRuntime } from "../../src/features/course/classroom/courseCatalog";
import { courseMap, type ClassCourseMap } from "../../src/features/course/classroom/courseMap";
import { buildClassTasks } from "./classPractice";

const map:ClassCourseMap = {
  title:"Sample",chapters:[{id:"chapter",title:"First",nodes:[{
    id:"draft-p",title:"Practice",content:"",materials:[],
    tasks:[{id:"a",title:"Task",required:true,practiceOnly:true}],
  }]}],
};
function sample(){
  const runtime = classroomCourseRuntime(map,"room","course",1);
  Object.assign(runtime.assignments[0],{
    description:"Sample",expectedOutput:"Result",acceptanceCriteria:["Valid"],
    workflowTemplateId:"template",classPractice:{minimumRuns:1,cases:[{name:"Case",id:"case",input:{}}]},
  });
  return runtime;
}
const titles = new Map([["draft-p","Practice"]]);
const privatePoints = new Set(titles.keys());
it("retains placement through both projections without a knowledge target",()=>{
  const runtime=sample();
  expect(runtime.assignmentCoverages).toEqual([]);
  const result=buildClassTasks(runtime,titles,{},privatePoints);
  expect(result.excluded).toEqual([]);
  expect(result.tasks[0]).toMatchObject({practicePointId:"draft-p",knowledge:[]});
  const projected=courseMap(runtime,new Map([["draft-p",{title:"Practice",description:""}]]));
  expect(projected.chapters[0].nodes[0].tasks).toEqual(map.chapters[0].nodes[0].tasks);
});
it("rejects unverified, detached and conflicting positions",()=>{
  const runtime=sample();
  expect(buildClassTasks(runtime,titles).tasks).toEqual([]);
  expect(buildClassTasks({...runtime,curriculumCoverages:[]},titles,{},privatePoints).tasks).toEqual([]);
  runtime.assignmentCoverages.push({id:"link",assignmentId:"a",nodeId:"draft-p",role:"assess"});
  expect(buildClassTasks(runtime,titles,{},privatePoints).tasks).toEqual([]);
});
