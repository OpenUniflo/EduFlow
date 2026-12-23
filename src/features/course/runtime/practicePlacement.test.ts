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
  expect(done.pointStates?.get(nodeId)?.label).toBe("已完成");
  expect(projection("accepted").pointStates?.get(nodeId)?.label).toBe("待评价");
  expect(done.routeStatus).toBe("completed");
  expect(done.chapters[0].learnedCount).toBe(1);
  expect(done.knowledgeStatusByNode.has(nodeId)).toBe(false);
  expect(projection("accepted").segment.complete).toBe(false);
  expect(projection("accepted").routeStatus).toBe("in_progress");
});

it("keeps a mastered point but reopens Home, navigation and practice when an added Micro is due",async()=>{
  const {buildHomeCourseProjection}=await import("../path/courseLearnerProjection");
  const {computeNavigationPlan}=await import("@/shared/learning/navigationEngine");
  const projection=buildHomeCourseProjection({
    runtime,records:[{nodeId,status:"mastered"}],graph,courseState:state,
    microFor:()=>({pathId:"added",title:"New",pendingRequired:true})
  });
  expect(projection.knowledgeStatusByNode.get(nodeId)).toBe("mastered");
  expect(projection.pointStates?.get(nodeId)?.label).toBe("基础已掌握 · 本课待补微学习");
  expect(projection.segment.complete).toBe(false);
  expect(projection.routeStatus).not.toBe("completed");
  expect(projection.assignments[0].eligibility.reason).toContain("必学微学习");
  const input={courseId,targetNodeIds:[nodeId],nodes:[{id:nodeId,title:"Sample",lessonOrder:0,coverageOrder:0}],
    prerequisiteEdges:[],knowledgeStatuses:{[nodeId]:"mastered" as const},assignments:[],assignmentOutcomes:{},
    materials:[],microPaths:[{id:"added",nodeId,order:0,required:true}],completedMicroPathIds:[]};
  expect(computeNavigationPlan(input).path[0].state).toBe("skipped");
  expect(computeNavigationPlan({...input,enforceRequiredMicro:true}).nextAction.resourceId).toBe("added");
  expect(computeNavigationPlan({...input,enforceRequiredMicro:true,completedMicroPathIds:["added"]}).path[0].state).toBe("skipped");
});

it("does not replace base requirements with additions or include a different course",async()=>{
  const {pendingLearnPath}=await import("../requiredMicro");
  const basePath={id:"base",knowledgeId:nodeId,title:"Sample",mode:"learn" as const,required:true,scope:"global" as const,status:"published" as const,estimatedMinutes:2,units:[]};
  const completed=new Set<string>();
  const reader={listPathsForKnowledge:()=>[{...basePath,id:"additional",courseId},{...basePath,id:"another",courseId:"other"},basePath,{...basePath,id:"optional",required:false}],
    getPathProgress:(id:string)=>completed.has(id)?{pathId:id,status:"completed" as const,updatedAt:"2026-01-01"}:undefined};
  expect(pendingLearnPath(reader,courseId,nodeId)?.id).toBe("base");
  completed.add("base");
  expect(pendingLearnPath(reader,courseId,nodeId)?.id).toBe("additional");
  completed.add("additional");
  expect(pendingLearnPath(reader,courseId,nodeId)).toBeUndefined();
});

it("counts a required practice over an optional original only in the assigned course",async()=>{
  const {buildHomeCourseProjection,projectCourseProgress}=await import("../path/courseLearnerProjection");
  const {selectCourseLearnPath}=await import("@/shared/learning/courseLearnPaths");
  const original={id:"optional",scope:"global",status:"published",mode:"learn",title:"Extra",required:false};
  const microFor=()=>selectCourseLearnPath([original],courseId,()=>false).asset;
  const view=buildHomeCourseProjection({runtime,courseState:state,records:[],graph,microFor});
  expect(view.routeStatus).toBe("completed");
  expect(view.segment.steps.map(step=>step.kind)).toEqual(["practice"]);
  expect(view.segment.complete).toBe(true);
  expect(view.chapters[0].learnedCount).toBe(1);
  expect(view.knowledgeStatusByNode.has(nodeId)).toBe(false);
  const elective=projectCourseProgress({runtime:{...runtime,assignments:[]},courseState:state,records:[],graph,microFor});
  expect(elective.requiredNodeIds).toEqual([]);
  expect(elective.completedIds.size).toBe(0);
  expect(elective.complete).toBe(false);
});

it("does not show another course or its frozen class edition as a platform learning step",async()=>{
  const {selectCourseLearnPath}=await import("@/shared/learning/courseLearnPaths");
  const path={id:"base",title:"Learn",scope:"global",mode:"learn",required:true,status:"published"};
  const foreign={...path,id:"foreign",courseId:"another",scope:"course"};
  const frozen={...path,id:"class",courseId,classEdition:true,scope:"course"};
  expect(selectCourseLearnPath([foreign,frozen],courseId,()=>false).asset).toBeUndefined();
  const referenced={...foreign,referenceCourseIds:[courseId]};
  const paths=[frozen,referenced,path];
  expect(selectCourseLearnPath(paths,courseId,()=>false).pending).toBe(path);
  expect(selectCourseLearnPath(paths,courseId,id=>id==="base").pending).toBe(referenced);
  expect(selectCourseLearnPath(paths,courseId,()=>true).asset).toMatchObject({pendingRequired:false,required:true});
});

it.each([true,false])("keeps the optional point complete for one cross-point task, required first=%s",async first=>{
  const {projectCourseProgress}=await import("../path/courseLearnerProjection");
  const nodes=[nodeId,"second"];
  const course={...base,assignments:[{...task,pointPlacement:undefined,completionCriterion:"accepted" as const}],
    curriculumCoverages:nodes.map((id,order)=>({...base.curriculumCoverages[0],id,nodeId:id,order})),
    assignmentCoverages:nodes.map((id,i)=>({id,nodeId:id,assignmentId:task.id,role:"practice" as const,required:i===0?first:!first}))};
  const result=projectCourseProgress({runtime:course,records:nodes.map(nodeId=>({nodeId,status:"mastered" as const})),courseState:state});
  expect(result.assignments).toHaveLength(1);
  expect(result.assignments[0].required).toBe(true);
  expect([...result.completedIds]).toEqual([nodes[first?1:0]]);
  expect(result.complete).toBe(false);
});
