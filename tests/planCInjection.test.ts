import {expect,it,vi} from "vitest";
import * as policy from "@/shared/learning/courseFrontier";
import {classPointProgress} from "@/features/course/classroom/classPointProgress";
import {projectCourseProgress} from "@/features/course/path/courseLearnerProjection";
import {draftTask,simulateCourse} from "@/features/course/classroom/courseSimulation";
import {computeNavigationPlan} from "@/shared/learning/navigationEngine";
import {routeCardDisplay} from "@/features/assistant/cardDisplay";
import {grant,map,nodes,runtime} from "./fixtures/plan-c/learnerSurface";

it("one frontier change moves both surfaces, teacher simulation, server plan and route action, then restores",()=>{
  const rows=nodes.map(n=>({id:n.id,taskId:n.id,publishedAt:grant.publishedAt,revision:grant.revision}));
  const teachers=nodes.map(n=>draftTask(runtime,map,n.id)!);
  function observe(){
    const issued=classPointProgress("sample",grant,map,rows,1,new Set());
    const simulation=simulateCourse(map,teachers,"course",1,[],{});
    const platform=projectCourseProgress({runtime,records:[]});
    const plan=computeNavigationPlan({nodes:nodes.map((n,i)=>({id:n.id,title:n.title,lessonOrder:i,coverageOrder:i})),
      courseId:"course",targetNodeIds:["a","b"],prerequisiteEdges:[],knowledgeStatuses:{},completedMicroPathIds:[],
      coursePoints:Object.fromEntries(nodes.map(n=>[n.id,{completed:false,optional:false,blockedBy:[],nextTaskId:n.id}])),
      microPaths:[],materials:[],assignments:[],assignmentOutcomes:{}});
    const card=routeCardDisplay({courseId:"course",courseTitle:map.title,next:plan.nextAction,
      segment:{steps:[],started:false,complete:false,completedCount:0,totalMinutes:0}});
    return [issued.nextPointId,simulation.progress.nextPointId,platform.frontier.current?.id,
      plan.nextAction.nodeId,card.action?.kind==="practice"?card.action.assignmentId:undefined];
  }
  expect(observe()).toEqual(Array(5).fill("a"));
  const original=policy.courseFrontier;
  const spy=vi.spyOn(policy,"courseFrontier").mockImplementation(points=>original([...points].reverse()));
  try {
    expect(observe()).toEqual(Array(5).fill("b"));
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(4);
  } finally {spy.mockRestore();}
  expect(observe()).toEqual(Array(5).fill("a"));
});
