import {it,expect} from "vitest";
import {computeNavigationPlan,navigationFrontier} from "@/shared/learning/navigationEngine";
import {courseStatus,nextRequiredTask} from "@/shared/learning/courseFrontier";
import {chapterCardDisplay,routeCardDisplay} from "@/features/assistant/cardDisplay";
import type {NavigationEngineInput} from "@/shared/learning/navigation";
import type {FirstSegment} from "@/shared/learning/firstSegment";

const segment:FirstSegment={steps:[],completedCount:0,totalMinutes:0,started:true,complete:false,
  currentStep:{kind:"practice",title:"Earlier",nodeId:"a",id:"task",assignmentId:"old",status:"now"}};
const unfinished={completed:false,optional:false,blockedBy:[]};
function display(coursePoints:NavigationEngineInput["coursePoints"],ids=["a","b"]){
  const input:NavigationEngineInput={courseId:"c",nodes:ids.map((id,i)=>({id,title:id,lessonOrder:i,coverageOrder:i})),
    targetNodeIds:["a","b"],prerequisiteEdges:[],knowledgeStatuses:{},coursePoints,
    assignments:[],assignmentOutcomes:{},microPaths:[],completedMicroPathIds:[],materials:[]};
  const plan=computeNavigationPlan(input);
  const card=routeCardDisplay({courseTitle:"Course",courseId:"c",segment,next:plan.nextAction,courseStatus:plan.courseStatus});
  expect(card.description).toBe(plan.nextAction.reason);
  const status=courseStatus(navigationFrontier(input,plan.path));
  const chapter=chapterCardDisplay({title:"Chapter",order:1,courseStatus:status,electiveCount:ids.length-status.requiredCount});
  expect(chapter.status).toEqual(card.status);
  if(!status.requiredCount)expect(chapter).not.toHaveProperty("percent");
  return card;
}
function route(coursePoints:NavigationEngineInput["coursePoints"]){
  return display(coursePoints).action;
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
  const waits={a:{...unfinished,wait:"review" as const},b:{...unfinished,wait:"issue" as const}};
  expect(route(waits)).toMatchObject({kind:"course",label:"查看完整路线"});
  expect(display(waits).status?.label).toBe("待评价、待发放");
  expect(route(waits)).toMatchObject({kind:"course",nodeId:undefined});
  const locked={a:{...unfinished,blockedBy:["b"]},b:{...unfinished,wait:"unverified" as const}};
  expect(display(locked).status?.label).toBe("前置未完成、完成依据待核对");
  expect(route(locked)).toMatchObject({kind:"course",nodeId:undefined});
  const optional={...unfinished,optional:true};
  expect(display({},[])).toMatchObject({status:{label:"暂无学习内容"},meta:[],action:{kind:"course"}});
  expect(display({a:optional,b:optional})).toMatchObject({status:{label:"仅选学"},meta:[],action:{kind:"course"}});
  const work={...unfinished,nextTaskId:"task"};
  for(const inProgress of [false,true]){
    const nextTaskCta=inProgress?"继续实践任务":"开始实践任务";
    const card=display({a:optional,b:{...work,inProgress,nextTaskCta}});
    expect(card.description).toContain(nextTaskCta);
    expect(card.status?.label).toBe(inProgress?"进行中":"未开始");
    expect(card.action).toMatchObject({kind:"practice",assignmentId:"task"});
  }
  expect(display({a:optional,b:{...work,completed:true}}).status?.label).toBe("已完成");
  const summary=routeCardDisplay({courseId:"c",courseTitle:"Course",segment:{...segment,complete:true}});
  expect(summary.status?.label).not.toBe("已完成");
  expect(summary.action).toMatchObject({kind:"course"});
});
