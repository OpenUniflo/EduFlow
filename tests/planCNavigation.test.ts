import {it,expect} from "vitest";
import {computeNavigationPlan} from "@/shared/learning/navigationEngine";
import {nextRequiredTask} from "@/shared/learning/courseFrontier";
import {routeCardDisplay} from "@/features/assistant/cardDisplay";
import type {NavigationEngineInput} from "@/shared/learning/navigation";
import type {FirstSegment} from "@/shared/learning/firstSegment";

const segment:FirstSegment={steps:[],completedCount:0,totalMinutes:0,started:true,complete:false,
  currentStep:{kind:"practice",title:"Earlier",nodeId:"a",id:"task",assignmentId:"old",status:"now"}};
const unfinished={completed:false,optional:false,blockedBy:[]};
function route(coursePoints:NavigationEngineInput["coursePoints"]){
  const plan=computeNavigationPlan({courseId:"c",nodes:["a","b"].map((id,i)=>({id,title:id,lessonOrder:i,coverageOrder:i})),
    targetNodeIds:["a","b"],prerequisiteEdges:[],knowledgeStatuses:{},coursePoints,
    assignments:[],assignmentOutcomes:{},microPaths:[],completedMicroPathIds:[],materials:[]});
  const card=routeCardDisplay({courseTitle:"Course",courseId:"c",segment,next:plan.nextAction});
  expect(card.description).toBe(plan.nextAction.reason);
  return card.action;
}
it("A65 skips optional and waiting points and the first accepted task even when the summary offers it",()=>{
  const task=nextRequiredTask({readingDue:false,microDue:false,missingTasks:["second"]},
    ["old","second"].map(assignmentId=>({assignmentId,eligibility:{canStart:true}})));
  expect(task).toBe("second");
  for(const a of [{...unfinished,optional:true},{...unfinished,wait:"review" as const}])
    expect(route({a,b:{...unfinished,nextTaskId:task}})).toMatchObject({kind:"practice",assignmentId:"second"});
});
it("A65 can open reading-only points and never invents a task for a blocked route",()=>{
  expect(route({a:{...unfinished,readingDue:true},b:unfinished})).toMatchObject({kind:"course",nodeId:"a",label:"阅读学习点"});
  expect(route({a:{...unfinished,wait:"review"},b:{...unfinished,wait:"issue"}})).toMatchObject({kind:"course",label:"查看完整路线"});
});
