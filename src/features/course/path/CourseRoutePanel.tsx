import { privatePracticeLabel } from "../classroom/practicePreviewContext";
import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import {meetsAssignmentRequirement} from "@/shared/learning/assignmentCompletion";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { NavigationDecision } from "@/shared/learning/navigation";
import { satisfiesTeachingPrerequisite } from "@/shared/learning/teachingPrerequisites";
import { type WindingStepInput } from "@/features/course/immersive/courseTreeLayout";
import { PointTrail, pointSummary } from "./PointTrail";
import { RouteNodeInspector } from "./RouteNodeInspector";
import { createPortal } from "react-dom";
import { BookOpen } from "lucide-react";
import { Link } from "react-router-dom";
import { ObjectShell } from "@/shared/ui/ObjectShell";
import { buildMaterialDeepLink } from "@/features/material/materialNavigation";
import { routePointId, type HomeCourseProjection } from "./courseLearnerProjection";
import "./coursePath.css";

export type CourseRouteStepAction = {
  step: WindingStepInput;
  nodeId: string;
  kind: "micro" | "practice" | "none";
  pathId?: string;
  assignmentId?: string;
  advice?:import("./platformNextPractice").PracticeAdvice;
};

export type CourseRouteMode = "side" | "page";

export function useCourseRouteSteps(projection: HomeCourseProjection, decision?: NavigationDecision | null) {
  const assignmentByStepId = useMemo(() => new Map(projection.assignments.map((entry) => [`assignment:${entry.assignmentId}`, entry])), [projection.assignments]);
  const {steps, tasks} = useMemo(() => {
    const pathByNode = new Map(decision?.path.map((item) => [item.nodeId, item]));
    const points=coursePreviewEnabled ? projection.pointStates : undefined;
    const next=decision?.nextAction;
    const currentId=next ? next.resourceKind==="assignment" ? "assignment:"+next.resourceId : next.nodeId
      : projection.nextPoint?.taskId ? "assignment:"+projection.nextPoint.taskId : projection.nextPoint?.id;
    const tasksAtNode = new Map<string, typeof projection.assignments>();
    for (const task of projection.assignments) {
      if (!task.nodeId) continue;
      const tasks = tasksAtNode.get(task.nodeId) ?? [];
      tasks.push(task);
      tasksAtNode.set(task.nodeId, tasks);
    }
    const tasks:WindingStepInput[]=[];
    const steps=projection.chapters.flatMap((chapter) => chapter.nodeIds.flatMap((nodeId) => {
      const id=routePointId(projection.chapters,chapter,nodeId);
      const meta = { chapterId: chapter.id, chapterTitle: chapter.title, chapterNumber: chapter.displayNumber };
      const micro = projection.microByNode.get(nodeId);
      const point=points?.get(nodeId);
      const learned = point?.complete ?? satisfiesTeachingPrerequisite(projection.knowledgeStatusByNode.get(nodeId));
      const current = (next?.nodeId ?? projection.nextPoint?.id) === nodeId;
      const path = pathByNode.get(nodeId);
      const knowledge: WindingStepInput = {
        requirement:point ? point.optional ? "optional" : "required" : undefined,
        ...meta, id, title: projection.titleByNode.get(nodeId) ?? nodeId, learned,
        status: path?.state === "blocked" || point?.wait === "prerequisite" ? "locked" : current ? "current" : learned ? "done" : point || path?.state === "eligible" || path?.state === "underway" ? "ready" : "locked",
        stateLabel: point?.label ?? (learned ? "已学" : path?.state === "underway" ? "学习中" : "待学习"),
        minutes: micro?.estimatedMinutes,
        kind: micro?.pathId ? "micro" : "none",
        meta: micro?.pathId ? point && micro.required===false ? "选学小练习" : "小练习" : undefined
      };
      const attached = (tasksAtNode.get(nodeId) ?? []).map((task): WindingStepInput => {
        const id = `assignment:${task.assignmentId}`;
        const done=meetsAssignmentRequirement(task.status,task.completionCriterion);
        return {
          ...meta, id, title: task.title, kind: "practice",
          requirement:points ? task.required ? "required" : "optional" : undefined,
          status: done ? "done" : currentId === id && task.eligibility.canStart ? "current" : task.eligibility.canStart || task.eligibility.viewOnly ? "ready" : "locked",
          stateLabel: done ? "已完成" : task.status==="started" ? "练习中" : "自主练习",
          minutes: task.estimatedMinutes,
          meta: privatePracticeLabel
        };
      });
      tasks.push(...attached);
      return {...knowledge,nodeId,summary:pointSummary(knowledge,attached.length,micro?.facts?.length || (micro?.pathId ? 1 : 0))};
    }));
    return {steps,tasks};
  }, [decision, projection]);

  function actionFor(step: WindingStepInput): CourseRouteStepAction {
    const task = assignmentByStepId.get(step.id);
    if(task){
      const next=decision?.nextAction;
      const selected=coursePreviewEnabled && next?.resourceKind==="assignment" &&
        next.resourceId===task.assignmentId && next.nodeId===task.nodeId;
      return {step,nodeId:task.nodeId,kind:"practice",assignmentId:task.assignmentId,
        ...(selected?{advice:{edition:decision?.courseRevision??"",point:task.nodeId,chapterId:step.chapterId}}:{})};
    }
    const nodeId=steps.find(point=>point.id===step.id)?.nodeId ?? step.id;
    const micro = projection.microByNode.get(nodeId);
    return micro?.pathId ? { step, nodeId, kind: "micro", pathId: micro.pathId } : { step, nodeId, kind: "none" };
  }

  return { steps, tasks, actionFor, assignmentByStepId };
}

/** Legacy document shell keeps goal evidence and material deep links.
 * Tasks are actions in the inspector, never positions along the trail. */
export function CourseRoutePanel({projection, decision, detailHost, microButtonLabel,focusNodeId,onLocate,onStart}:{
  projection:HomeCourseProjection; decision?:NavigationDecision|null;
  detailHost?:HTMLElement|null; microButtonLabel?(pathId:string):string;
  focusNodeId?:string; onLocate?(node:string,step:string):void;
  onStart(action:CourseRouteStepAction):void;
}) {
  const {steps,tasks,assignmentByStepId,actionFor}=useCourseRouteSteps(projection,decision);
  const [selected,select]=useState<string>();
  const lane=useRef<HTMLDivElement>(null);
  const anchor=useRef<HTMLButtonElement|undefined>(undefined);
  const current=steps.find(step=>step.status==="current") ?? steps.find(step=>step.status==="ready");
  const step=steps.find(p=>p.id===selected);
  const focus=focusNodeId && (assignmentByStepId.get(focusNodeId)?.nodeId??focusNodeId);
  useLayoutEffect(()=>{
    const el=lane.current!;
    const target=[...el.querySelectorAll<HTMLElement>("[data-point]")].find(b=>b.dataset.point===(focus||current?.id));
    if(target)el.scrollTop+=target.getBoundingClientRect().top-el.getBoundingClientRect().top-el.clientHeight*.35;
  },[focus,current?.id]);
  function open(id:string){
    anchor.current=lane.current?.querySelector<HTMLButtonElement>('[data-point="'+CSS.escape(id)+'"]')??undefined;
    select(id);onLocate?.(steps.find(p=>p.id===id)?.nodeId ?? id,id);
  }
  function close(){
    select(undefined);
    anchor.current?.focus({preventScroll:true});
  }
  const attached=tasks.filter(task=>assignmentByStepId.get(task.id)?.nodeId===step?.nodeId && task.chapterId===step?.chapterId);
  const path=step && projection.microByNode.get(step.nodeId);
  const prerequisites=step && projection.prerequisitesByNode.get(step.nodeId);
  const practice=tasks.find(t=>t.status==="current" && assignmentByStepId.get(t.id)?.nodeId===current?.nodeId);
  const label=practice ? (assignmentByStepId.get(practice.id)?.status==="started"?"继续实践":"开始实践") :
    current && projection.microByNode.get(current.nodeId)?.started ? "继续练习":"开始学习";
  return <div ref={lane} className="ef-study ef-study-pane ef-legacy-road">
    <PointTrail points={steps} selected={selected} inspecting={!!step} open={open} current={current?.id} label={label}
      resume={()=>{
        if(practice)onStart(actionFor(practice));
        else if(current && label==="继续练习")onStart(actionFor(current));
        else if(current)open(current.id);
      }}/>
    {step && detailHost && createPortal(<RouteNodeInspector anchor={anchor.current} title={step.title} onClose={close}>
      <ObjectShell size="panel" className="ef-course-route-detail" title={step.title} kicker="学习点" icon={<BookOpen size={17}/>}
        context={step.stateLabel}>
        <p>{projection.detailsByNode.get(step.nodeId)?.description}</p>
        {!!prerequisites?.length && <section><h3>前置学习点</h3>{prerequisites.map(id=>
          <button className="ef-ui-btn ef-ui-btn--ghost ef-ui-btn--32" key={id} disabled={!steps.some(s=>s.id===id)}
            onClick={()=>open(id)}>{projection.titleByNode.get(id)??id} · {satisfiesTeachingPrerequisite(projection.knowledgeStatusByNode.get(id))?"已学":"待学习"}</button>)}</section>}
        {path?.pathId && <section><h3>小练习</h3>
          <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32"
            disabled={step.status==="locked" || !!path.issue} onClick={()=>onStart(actionFor(step))}>
            {microButtonLabel?.(path.pathId)??"打开小练习"}</button>
        </section>}
        {!!attached.length && <section><h3>实践任务</h3>{attached.map(item=>{
          const task=assignmentByStepId.get(item.id)!;
          const resource=projection.routeResources.get(task.assignmentId);
          return <details key={item.id}>
            <summary>{task.title} · {item.stateLabel}</summary>
            <p>{task.assignment.description}</p>
            {task.eligibility.reason && <p>{task.eligibility.reason}</p>}
            {resource && <Link className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" to={buildMaterialDeepLink({courseId:projection.courseId,...resource})}>打开手册与模板</Link>}
            {task.assignment.requirements.length>0 && <ol>{task.assignment.requirements.map((v,i)=><li key={i}>{v}</li>)}</ol>}
            <p>{task.assignment.expectedOutput}</p>
            {task.assignment.acceptanceCriteria.length>0 && <ul>{task.assignment.acceptanceCriteria.map((v,i)=><li key={i}>{v}</li>)}</ul>}
            <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" disabled={item.status==="locked" || step.status==="locked" && !task.eligibility.viewOnly}
              onClick={()=>onStart(actionFor(item))}>打开练习</button>
          </details>;
        })}</section>}
      </ObjectShell>
    </RouteNodeInspector>,detailHost)}
  </div>;
}
