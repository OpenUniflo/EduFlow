import {expect,it} from "vitest";
import {buildCourseGraphData} from "./courseRuntime";
import {routeOnlyKnowledgeGraph as graph,routeOnlyRuntime as base} from "./courseFoundation.fixture";
import {courseAssignmentEligibility} from "../assignmentExperience";
import {projectRouteAssignments} from "@/shared/learning/routeAssignments";
import type {UserCourseState} from "../types";

const nodeId="route-knowledge",courseId=base.course.id;
const pointPlacement={nodeId,required:true};
const task={courseId,id:"exercise",title:"Practice",description:"",requirements:[],acceptanceCriteria:[],
  expectedOutput:"",mode:"instruction" as const,order:0,pointPlacement,completionCriterion:"submitted" as const};
const runtime={...base,assignments:[task]};
const state:UserCourseState={userId:"s",courseId,isActive:true,updatedAt:"",materialStates:{},
  assignmentStates:{exercise:{assignmentId:task.id,status:"submitted"}}};
it("projects unassessed practice in the tree without adding knowledge coverage or reporting acceptance",()=>{
  const result=buildCourseGraphData(runtime,state,graph);
  expect(result.knowledgeNodes[0].assignmentContexts[0]).toMatchObject({practiceOnly:true,state:{status:"submitted"}});
  expect(result.knowledgeNodes[0].assignmentStateSummary).toMatchObject({completedCount:1,inProgressCount:0});
  expect(result.chapters[0].assignmentSummary.assignmentCount).toBe(1);
  expect(runtime.assignmentCoverages).toEqual([]);
  const review=buildCourseGraphData({...runtime,assignments:[{...task,completionCriterion:"accepted"}]},state,graph);
  expect(review.knowledgeNodes[0].assignmentStateSummary).toMatchObject({completedCount:0,inProgressCount:1});
});
it("requires the actual point, a clear prerequisite path and no conflicting assessment",()=>{
  expect(courseAssignmentEligibility(runtime,task.id,[],undefined,graph).canStart).toBe(true);
  expect(courseAssignmentEligibility(runtime,task.id,[],undefined,{...graph,nodes:[]}).canStart).toBe(false);
  const blocked={...graph,edges:[{id:"e",source:"before",target:nodeId,relation:"prerequisite" as const,strength:"hard" as const,reason:""}]};
  expect(courseAssignmentEligibility(runtime,task.id,[],undefined,blocked).canStart).toBe(false);
  expect(courseAssignmentEligibility({...runtime,assignmentCoverages:[{id:"a",nodeId,assignmentId:task.id,role:"practice"}]},task.id,[],undefined,graph).canStart).toBe(false);
});
it("anchors an unassessed route task to its own point and never assumes it is accessible",()=>{
  const data={orderedNodeIds:[nodeId,"other"],assignments:[{assignmentId:task.id,order:0,title:task.title,pointPlacement}],
    coverages:[],dependencies:[],knowledgeStatuses:new Map(),assignmentStatuses:new Map(),published:true};
  expect(projectRouteAssignments(data)[0].eligibility.canStart).toBe(false);
  expect(projectRouteAssignments({...data,accessiblePoints:new Set([nodeId])})[0]).toMatchObject({nodeId,required:true,eligibility:{canStart:true}});
});

it("uses the same receipt criterion on Home, route and chapter without changing knowledge",async()=>{
  const {buildHomeCourseProjection}=await import("../path/courseLearnerProjection");
  const projection=(completionCriterion:"submitted"|"accepted")=>buildHomeCourseProjection({
    runtime:{...runtime,assignments:[{...task,completionCriterion}]},records:[],graph,courseState:state,microFor:()=>undefined,
  });
  const done=projection("submitted");
  expect(done.segment.complete).toBe(true);
  expect(done.routeStatus).toBe("completed");
  expect(done.chapters[0].learnedCount).toBe(1);
  expect(done.knowledgeStatusByNode.has(nodeId)).toBe(false);
  expect(projection("accepted").segment.complete).toBe(false);
  expect(projection("accepted").routeStatus).toBe("in_progress");
});
