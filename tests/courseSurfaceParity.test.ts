import {issuedRoute} from "@/features/home/useClassRoute";
import {expect,it} from "vitest";
import {classPointProgress} from "../api/_lib/classPointProgress";
import {courseStops} from "@/features/course/classroom/courseStops";
import {classStructure} from "@/features/course/classroom/classPlane";
import {projectCourseProgress} from "@/features/course/path/courseLearnerProjection";
import {computeNavigationPlan} from "@/shared/learning/navigationEngine";
import {grant,map,nodes,deliveries,runtime} from "./fixtures/plan-c/learnerSurface";

it.each(["issue","review"] as const)("A54/A65 route, class, preview and navigation skip %s while preserving positions",reason=>{
  const original=classStructure(map);
  const rows=reason==="issue"?deliveries.slice(1):deliveries;
  const progress=classPointProgress("sample",grant as never,map,rows as never,1,new Set());
  expect(progress.nextPointId).toBe("b");
  expect(progress.nextTaskId).toBe("b");
  const input={courseId:"course",targetNodeIds:[],nodes:nodes.map(({id,title},lessonOrder)=>({id,title,lessonOrder,coverageOrder:0})),
    prerequisiteEdges:[],knowledgeStatuses:{},microPaths:[{id:"path",nodeId:"b",order:0,required:true}],
    assignments:[],assignmentOutcomes:{},completedMicroPathIds:[],materials:[],
    coursePoints:{a:{completed:false,optional:false,blockedBy:[],wait:reason},b:{completed:false,optional:false,blockedBy:[]}}};
  expect(computeNavigationPlan(input).nextAction).toMatchObject({nodeId:"b",resourceId:"path"});
  const blocked=computeNavigationPlan({...input,coursePoints:{...input.coursePoints,b:{...input.coursePoints.b,wait:"review"}}});
  expect(blocked.nextAction.resourceKind).toBe("course");
  expect(blocked.nextAction.reason).toContain("Point b · 待评价");
  for(const role of ["preview","learner"] as const){
    const route=courseStops(map,new Set(),role,undefined,undefined,true,undefined,progress.waits);
    expect(route.steps.map(s=>s.id)).toEqual(["a","b"]);
    expect(route.placements.map(s=>[s.chapterId,s.nodeId])).toEqual([["ch","a"],["ch","b"],["repeat","a"]]);
    expect(route.courseStatus.requiredCount).toBe(2);
    expect(new Set(route.placements.map(s=>s.id)).size).toBe(3);
    expect(route.current?.id).toBe("b");
    expect(route.waiting).toEqual([{id:"a",reason}]);
  }
  expect(classStructure(map)).toBe(original);
});
it("A65 platform requires acceptance and keeps returned work actionable",()=>{
  for(const [status,expected] of [["submitted","b"],["accepted","b"],["needs_revision","a"]]){
    const progress=projectCourseProgress({runtime,records:[],courseState:{assignmentStates:{a:{status}}} as never});
    expect(progress.frontier.current?.id).toBe(expected);
    expect(progress.requiredNodeIds).toEqual(["a","b"]);
  }
});

it("A54 reading counts only in the assigned edition and unlocks the next point",()=>{
  const a={...nodes[0],tasks:[],readingRequired:true,minimumReadingSeconds:1};
  const editionMap={...map,chapters:[{...map.chapters[0],nodes:[a,nodes[1]]}],
    relations:[{id:"req",source:"a",target:"b",strength:"hard" as const}]};
  const course={...runtime,editionMap,assignments:runtime.assignments.slice(1)};
  for(const revision of ["old",runtime.revision]){
    const current=revision===runtime.revision;
    const courseState={userId:"sample",courseId:course.course.id,isActive:true,updatedAt:"2026-01-01",
      assignmentStates:{},materialStates:{},readingResults:{revision,points:{a:"2026-01-01"}}};
    const progress=projectCourseProgress({runtime:course,records:[],courseState});
    expect(progress.requiredNodeIds).toEqual(["a","b"]);
    expect(progress.completedIds.has("a")).toBe(current);
    expect(progress.pointStates.get("b")?.wait).toBe(current?undefined:"prerequisite");
    expect(progress.frontier.current?.id).toBe(current?"b":"a");
  }
});

it("keeps Home stops at their teaching positions and limits task access to the issued edition", () => {
  const rows = deliveries.map(row => ({ ...row, latest:null, started:false }));
  const target = {kind:"class-route" as const, courseId:grant.courseId, classId:grant.classId,
    deliveryId:rows[0].id, revision:grant.revision};
  const edition = {map, revision:grant.revision, optional:["b"]};
  const roster = {access:[grant], deliveries:rows};
  const route = issuedRoute(target,roster,edition);
  if (!route || route.tasksOnly) throw Error("Full course grant expected");
  expect(route.steps.map(step => [step.nodeId,step.chapterId,step.requirement])).toEqual([
    ["a","ch","required"],["b","ch","optional"],["a","repeat","required"]
  ]);
  expect(new Set(route.steps.map(step=>step.id)).size).toBe(3);
  expect(route.practice.byId.get("a")?.deliveryId).toBe(rows[0].id);
  expect(issuedRoute({...target,classId:"other"},roster,edition)).toBeUndefined();
  expect(issuedRoute(target,roster,{...edition,revision:2})).toBeUndefined();
  const task = issuedRoute(target,{deliveries:[rows[0]]},edition);
  expect(task?.tasksOnly).toBe(true);
  expect(task).not.toHaveProperty("edition");
  expect(task?.steps.map(step=>step.id)).toEqual(["assignment:a"]);
});
