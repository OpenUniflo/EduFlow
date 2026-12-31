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
it("lists an uncovered point alongside a due Micro without asking for mastered coverage again",()=>{
  const ids=[nodeId,"pending","missing"];
  const course={...runtime,assignments:[{...task,pointPlacement:undefined}],
    curriculumCoverages:ids.map((id,order)=>({...base.curriculumCoverages[0],id,nodeId:id,order})),
    assignmentCoverages:ids.map(id=>({id,nodeId:id,assignmentId:task.id,role:"practice" as const,required:true}))};
  const visible={...graph,nodes:ids.map(id=>({...graph.nodes[0],id,title:id}))};
  const facts=[{nodeId,status:"mastered" as const},{nodeId:"pending",status:"learned" as const}];
  const gate=courseAssignmentEligibility(course,task.id,facts,undefined,visible,true,
    new Map([["pending",{required:true,pendingRequired:true}]]));
  expect(gate.missingPoints?.map(point=>[point.id,point.kind])).toEqual([["pending","micro"],["missing","knowledge"]]);
  expect(gate.canStart).toBe(false);
  expect(courseAssignmentEligibility(course,task.id,[...facts,{nodeId:"missing",status:"learned"}],undefined,visible).canStart).toBe(true);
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
  expect(projection.pointStates?.get(nodeId)?.label).toBe("基础已掌握 · 本课待补小练习");
  expect(projection.segment.complete).toBe(false);
  expect(projection.routeStatus).not.toBe("completed");
  expect(projection.assignments[0].eligibility.reason).toContain("必学小练习");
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

it("keeps the selected course Micro version separate from a newer map path and its live progress",async()=>{
  const {selectCourseLearnPath}=await import("@/shared/learning/courseLearnPaths");
  const {projectCourseProgress}=await import("../path/courseLearnerProjection");
  const mapPath={id:"base",revision:2,title:"New",scope:"global",mode:"learn",required:true,status:"published"};
  const task={id:mapPath.id,revision:1,available:true,required:true,started:false};
  const scope={courseId,pointId:nodeId,revision:"v1",binding:"edition" as const,paths:[task]};
  const unavailable=selectCourseLearnPath([mapPath],courseId,()=>true,undefined,scope);
  expect(unavailable.visible).toEqual([]);
  expect(unavailable.issue).toBe("unavailable");
  expect(projectCourseProgress({runtime:{...runtime,revision:"v1"},records:[],graph,courseState:state,
    microFor:()=>unavailable.asset}).pointStates.get(nodeId)?.wait).toBe("unavailable");
  const empty=selectCourseLearnPath([mapPath],courseId,()=>true,undefined,{...scope,binding:"empty",paths:[]});
  expect(empty.asset).toMatchObject({required:false,pendingRequired:false,facts:[]});
  expect(empty.visible).toEqual([]);
  const unknown=selectCourseLearnPath([mapPath],courseId,()=>true,undefined,{...scope,binding:"unknown",paths:[]});
  expect(unknown.asset).toMatchObject({required:true,pendingRequired:true,issue:"unknown"});
  expect(projectCourseProgress({runtime:{...runtime,revision:"v2"},records:[],graph,courseState:state,
    microFor:()=>empty.asset}).pointStates.get(nodeId)?.wait).toBe("unverified");
  expect(selectCourseLearnPath([mapPath],"another",()=>true,undefined,scope).issue).toBe("unknown");
  const earned=selectCourseLearnPath([mapPath],courseId,()=>false,undefined,{...scope,paths:[{...task,completedAt:50,title:"Original",estimatedMinutes:4}]});
  expect(earned.asset).toMatchObject({pendingRequired:false,facts:[{completedAt:50,complete:true}]});
  const {buildFirstSegment}=await import("@/shared/learning/firstSegment");
  expect(buildFirstSegment({orderedNodeIds:[nodeId,nodeId],knowledgeStatusByNode:new Map(),practiceByNode:new Map(),
    microByNode:new Map([[nodeId,earned.asset!]])})).toMatchObject({
    steps:[{pathId:"base",status:"done",title:"Original",minutes:4}],completedCount:1,totalMinutes:4,complete:true,
  });
  expect(earned.asset?.pathId).toBeUndefined();
  const current=selectCourseLearnPath([mapPath],courseId,()=>true,undefined,{...scope,paths:[{...task,revision:2}]});
  expect(current.pending).toBe(mapPath);
  const options=["first","second"].map(id=>({...mapPath,id,required:false,scope:"course",courseId}));
  const paths=[{...task,revision:2,completedAt:50},...options.map(p=>({...task,id:p.id,revision:2,required:false,sourceCourseId:courseId}))];
  expect(selectCourseLearnPath([mapPath,...options],courseId,()=>false,"second",{...scope,paths}).asset)
    .toMatchObject({pathId:"second",pendingRequired:false});
  expect(selectCourseLearnPath([mapPath],courseId,()=>true,undefined,{...scope,binding:"legacy",paths:[]}).visible).toEqual([]);
  expect(selectCourseLearnPath([mapPath],courseId,()=>false).pending).toBe(mapPath);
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
  const records=nodes.map(nodeId=>({nodeId,status:"mastered" as const}));
  const unassigned=projectCourseProgress({runtime:course,records,courseState:state});
  expect([...unassigned.completedIds]).toEqual([]);
  expect(unassigned.pointStates.get(nodes[first?1:0])?.optional).toBe(true);
  const targets=nodes.map(nodeId=>({courseId,nodeId,required:true}));
  const result=projectCourseProgress({runtime:{...course,targetKnowledge:targets},records,courseState:state});
  expect(result.assignments).toHaveLength(1);
  expect(result.assignments[0].required).toBe(true);
  expect([...result.completedIds]).toEqual([nodes[first?1:0]]);
  expect(result.complete).toBe(false);
});
