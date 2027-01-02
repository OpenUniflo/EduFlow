import { privatePracticeLabel } from "../classroom/practicePreviewContext";
import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import {meetsAssignmentRequirement} from "@/shared/learning/assignmentCompletion";
import { type ComponentProps, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { NavigationDecision } from "@/shared/learning/navigation";
import { satisfiesTeachingPrerequisite } from "@/shared/learning/teachingPrerequisites";
import { buildWindingRoute, type WindingStep, type WindingStepInput } from "@/features/course/immersive/courseTreeLayout";
import { CourseRouteView } from "@/features/course/immersive/CourseRouteView";
import { RouteNodeInspector } from "./RouteNodeInspector";
import { createPortal } from "react-dom";
import { BookOpen, Wrench, X } from "lucide-react";
import { Link } from "react-router-dom";
import { ObjectShell } from "@/shared/ui/ObjectShell";
import { buildMaterialDeepLink } from "@/features/material/materialNavigation";
import type { HomeCourseProjection } from "./courseLearnerProjection";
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
  const steps = useMemo<WindingStepInput[]>(() => {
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
    return projection.chapters.flatMap((chapter) => chapter.nodeIds.flatMap((nodeId) => {
      const meta = { chapterId: chapter.id, chapterTitle: chapter.title, chapterNumber: chapter.displayNumber };
      const micro = projection.microByNode.get(nodeId);
      const point=points?.get(nodeId);
      const learned = point?.complete ?? satisfiesTeachingPrerequisite(projection.knowledgeStatusByNode.get(nodeId));
      const current = currentId === nodeId;
      const path = pathByNode.get(nodeId);
      const knowledge: WindingStepInput = {
        requirement:point ? point.optional ? "optional" : "required" : undefined,
        ...meta, id: nodeId, title: projection.titleByNode.get(nodeId) ?? nodeId, learned,
        status: path?.state === "blocked" ? "locked" : current ? "current" : learned ? "done" : path?.state === "eligible" || path?.state === "underway" ? "ready" : "locked",
        stateLabel: point?.label ?? (learned ? "已学" : path?.state === "underway" ? "学习中" : "待学习"),
        minutes: micro?.estimatedMinutes,
        kind: micro?.pathId ? "micro" : "none",
        meta: micro?.pathId ? point && micro.required===false ? "选学小练习" : "小练习" : undefined
      };
      const tasks = (tasksAtNode.get(nodeId) ?? []).map((task): WindingStepInput => {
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
      return [knowledge, ...tasks];
    }));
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
    const micro = projection.microByNode.get(step.id);
    return micro?.pathId ? { step, nodeId: step.id, kind: "micro", pathId: micro.pathId } : { step, nodeId: step.id, kind: "none" };
  }

  return { steps, actionFor, assignmentByStepId };
}

/**
 * The learner route shown on the Course page and in the Home side panel. It is
 * a normal web document: every chapter of the Course on one continuous road,
 * with no folded rows and no 3D. Layout is derived only from the Course order,
 * the learner's status and the panel width; selection and scrolling live inside
 * CourseRouteView and never recompute these coordinates.
 */
export function CourseRoutePanel({
  projection,
  decision,
  courseTitle,
  showHeader = true,
  width = 560,
  labelWidth,
  mode = "side",
  measureEpoch = 0,
  detailHost, microButtonLabel,
  focusNodeId, onLocate,
  onStart
}: {
  projection: HomeCourseProjection;
  decision?: NavigationDecision | null;
  courseTitle: string;
  showHeader?: boolean;
  width?: number;
  labelWidth?: number;
  mode?: CourseRouteMode;
  measureEpoch?: number;
  /** Open the route at this Knowledge step (chapter/card deep link). */
  focusNodeId?: string;
  onLocate?(node:string,step:string):void;
  detailHost?: HTMLElement | null;
  microButtonLabel?(pathId: string): string;
  onStart(action: CourseRouteStepAction): void;
}) {
  const { steps, actionFor, assignmentByStepId } = useCourseRouteSteps(projection, decision);

  function detailsFor(step: WindingStep, close: () => void, anchor: HTMLButtonElement | undefined, layout: ReturnType<typeof buildWindingRoute>) {
    const action = actionFor(step);
    const task = assignmentByStepId.get(step.id);
    const resource = task && projection.routeResources.get(task.assignmentId);
    const prerequisiteIds = task?.nodeIds ?? projection.prerequisitesByNode.get(step.id) ?? [];
    const description = task?.assignment.description || projection.detailsByNode.get(step.id)?.description;
    const nextKnowledge = task && !task.required ? layout.steps.slice(step.index + 1).find((item) => item.kind === "micro" && item.status === "ready") : undefined;
    const shell = <ObjectShell size="panel" className="ef-course-route-detail" dataFloatingPanel={!detailHost}
      title={step.title} kicker={task ? "实践任务" : detailHost && action.pathId ? "小练习" : "学习点"} icon={task ? <Wrench size={17} /> : <BookOpen size={17} />}
      context={detailHost && action.pathId ? [step.minutes && `约 ${step.minutes} 分钟`, `学习点：${step.stateLabel}`].filter(Boolean).join(" · ") : step.meta ?? step.stateLabel}
      tools={!detailHost && <button type="button" className="ef-home-icon" aria-label="关闭节点详情" onClick={close}><X size={16} /></button>}
      footer={<div className="ef-course-route-detail-actions">
        {step.status !== "locked" && action.kind !== "none" && <button type="button" className="ef-ui-btn ef-ui-btn--primary ef-ui-btn--32" onClick={() => onStart(action)}>
          {task ? "打开练习" : microButtonLabel && action.pathId ? microButtonLabel(action.pathId) : step.learned ? "复习小练习" : "打开小练习"}
        </button>}
        {nextKnowledge && <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => onStart(actionFor(nextKnowledge))}>继续学习 {nextKnowledge.title}</button>}
      </div>}>
      {description && <section><h3>{task ? "任务目标" : "学习目标"}</h3><p>{description}</p></section>}
      <section><h3>先修知识</h3>
        {prerequisiteIds.length ? <ul>{prerequisiteIds.map((id) => {
          const learned = satisfiesTeachingPrerequisite(projection.knowledgeStatusByNode.get(id));
          const related = layout.steps.find((item) => item.id === id);
          return <li key={id}><span>{projection.titleByNode.get(id) ?? id} · {learned ? "已学" : "待学习"}</span>
            {!learned && related?.kind === "micro" && <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => onStart(actionFor(related))}>去学习</button>}
          </li>;
        })}</ul> : <p>无先修学习点</p>}
      </section>
      {task && <>
        {!task.eligibility.viewOnly && task.eligibility.reason && <p role="status">{task.eligibility.reason}</p>}
        {resource && <Link to={buildMaterialDeepLink({ courseId: projection.courseId, ...resource })}>打开手册与模板</Link>}
        {task.assignment.requirements.length > 0 && <section><h3>任务步骤</h3><ol>{task.assignment.requirements.map((item, index) => <li key={index}>{item}</li>)}</ol></section>}
        <section><h3>预期成果</h3><p>{task.assignment.expectedOutput}</p></section>
        <section><h3>自查标准</h3><ul>{task.assignment.acceptanceCriteria.map((item, index) => <li key={index}>{item}</li>)}</ul></section>
      </>}
    </ObjectShell>;
    return detailHost ? createPortal(<RouteNodeInspector anchor={anchor} title={step.title} onClose={close}>{shell}</RouteNodeInspector>, detailHost) : shell;
  }

  return <CourseRouteTrack steps={steps} courseTitle={courseTitle} mode={mode} measureEpoch={measureEpoch}
    width={width} labelWidth={labelWidth} focusStepId={focusNodeId} sidebar={!!detailHost} showHeader={showHeader}
    microActionLabel={microButtonLabel ? step => {
      const micro = projection.microByNode.get(step.id);
      return micro?.pathId ? microButtonLabel(micro.pathId) : undefined;
    } : undefined}
    renderDetails={detailsFor}
    onSelect={step=>{
      const node=actionFor(step).nodeId;
      if(node)onLocate?.(node,step.id);
    }}
    onStart={(step) => onStart(actionFor(step))}
  />;
}

/** Shares the road and its measured scrollport without sharing course facts or actions. */
type TrackProps = Pick<ComponentProps<typeof CourseRouteView>, "steps" | "courseTitle" | "mode" | "measureEpoch" |
  "focusStepId" | "showHeader" | "labelWidth" | "microActionLabel" | "sidebar" | "onStart" | "onSelect" | "trail"> & {
  width: number;
  renderDetails?(step: WindingStep, close: () => void, anchor: HTMLButtonElement | undefined,
    layout: ReturnType<typeof buildWindingRoute>): React.ReactNode;
};

export function CourseRouteTrack({ steps, mode, width, labelWidth, sidebar, renderDetails, ...props }: TrackProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [hostWidth, setHostWidth] = useState<number | null>(null);
  const lastSideWidth = useRef<number | null>(null);

  // The route must follow the real container, including the 460px side panel
  // at 1280 and the 420px one below it. Reserve 16px for a classic scrollbar.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const measure = () => {
      // A hidden tab has no layout box. Keep the last real width and its chapter positions.
      if (!host.clientWidth) return;
      const next = Math.max(280, Math.floor(host.clientWidth / 8) * 8 - 16);
      setHostWidth((current) => current === next ? current : next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const fittedWidth = Math.min(width, hostWidth ?? width);
  // Switching side/page moves the same instance into a wider host; keep the
  // side-form coordinates so scroll and selection cannot jump with the morph.
  const effectiveWidth = mode === "page" && lastSideWidth.current ? lastSideWidth.current : fittedWidth;
  useLayoutEffect(() => {
    if (mode !== "page") lastSideWidth.current = fittedWidth;
  }, [fittedWidth, mode]);

  const cardWidth = effectiveWidth < 400 ? 120 : effectiveWidth < 480 ? 140 : effectiveWidth < 540 ? 160 : 200;
  const maxLabelWidth = effectiveWidth < 400 ? 90 : effectiveWidth < 480 ? 110 : effectiveWidth < 540 ? 130 : 140;
  const resolvedLabelWidth = Math.min(labelWidth ?? maxLabelWidth, maxLabelWidth);
  const layout = useMemo(() => buildWindingRoute(steps, effectiveWidth, undefined, !!sidebar), [effectiveWidth, steps, sidebar]);
  return <div className={sidebar ? "ef-course-route-host ct-road" : "ef-course-route-host"} ref={hostRef}>
    <CourseRouteView {...props} layout={layout} steps={steps} mode={mode} sidebar={sidebar}
      cardWidth={cardWidth} labelWidth={resolvedLabelWidth}
      usingActiveRoute routeRecommended reducedMotion={false} showAdjust={false}
      renderDetails={renderDetails ? (step, close, anchor) => renderDetails(step, close, anchor, layout) : undefined}
    />
  </div>;
}
