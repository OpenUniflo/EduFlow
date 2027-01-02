import type { HomeCourseProjection } from "@/features/course/path/courseLearnerProjection";
import { useCourseRouteSteps, type CourseRouteStepAction } from "@/features/course/path/CourseRoutePanel";
import type { NavigationDecision } from "@/shared/learning/navigation";
import { privateDraftKey, usePracticePreview } from "@/features/course/classroom/practicePreviewContext";
import { CourseExercise } from "@/features/course/classroom/CourseNodeReading";
import { ChevronRight, NotebookPen } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import type { RouteContinuation } from "./HomeRoutePanel";
import { NextPoint } from "./NextPoint";
import { PointTrail, pointSummary } from "./PointTrail";
import type { StudyNavigation } from "./useStudyPane";

export function CourseStudy({owner,projection,decision,nav,focusNodeId,onStart,continuation}:{
  owner:string;projection:HomeCourseProjection;decision?:NavigationDecision|null;nav:StudyNavigation;
  continuation?:RouteContinuation;focusNodeId?:string;onStart(action:CourseRouteStepAction):void;
}) {
  const {steps,actionFor,assignmentByStepId} = useCourseRouteSteps(projection,decision);
  const tasks = steps.filter(step => step.kind === "practice");
  const at = (nodeId:string) => tasks.filter(task => assignmentByStepId.get(task.id)?.nodeId === nodeId);
  const points = steps.filter(step => step.kind !== "practice").map(step => {
    const path = projection.microByNode.get(step.id);
    return {...step,nodeId:step.id,summary:pointSummary(step,at(step.id).length,path?.pathId ? 1 : 0)};
  });
  const preview = usePracticePreview();
  const draftTask = preview && tasks.find(step => {
    const row = assignmentByStepId.get(step.id);
    if (!row?.eligibility.canStart || !projection.revision || step.status === "done" ||
      !points.some(point => point.id === row.nodeId && point.status !== "locked")) return false;
    try { return !!sessionStorage.getItem(privateDraftKey(owner,projection.courseId,projection.revision,row.assignmentId)); }
    catch { return false; }
  });
  const currentTask = draftTask ?? tasks.find(task => task.status === "current");
  const current = points.find(p => p.id === (currentTask && assignmentByStepId.get(currentTask.id)?.nodeId)) ??
    points.find(p => p.status === "current") ?? points.find(p => p.status === "ready") ?? points.find(p => p.learned);
  const selected = points.find(p => p.id === nav.page?.point);
  if (!nav.page) return <PointTrail points={points} current={current?.id} focusNodeId={focusNodeId}
    label={currentTask ? "继续实践" : current?.learned ? "回顾学习" : current?.stateLabel === "未开始" ? "开始学习" : "继续学习"}
    open={point => nav.go({point})} resume={()=>{
      if (draftTask) onStart(actionFor(draftTask));
      else if (continuation?.run && (!projection.courseStatus || projection.courseStatus.state==="open")) continuation.run();
      else if (currentTask) onStart(actionFor(currentTask));
      else if (current && projection.microByNode.get(current.id)?.started && current.status !== "locked") onStart(actionFor(current));
      else if (current) nav.go({point:current.id});
    }}/>;
  if (!selected) return <Button onClick={nav.back}>返回路线</Button>;
  const path = projection.microByNode.get(selected.id);
  const list = at(selected.id);
  return <div className="ef-study-content">
    <article className="course-reading">
      <div className="cr-eyebrow">第 {selected.chapterNumber} 章 · {selected.chapterTitle}</div>
      <h2>{selected.title}</h2><small>{selected.stateLabel}</small>
      {selected.status==="locked" ? <p>请先完成前置学习。</p> : <>
      <p className="ct-read">{projection.detailsByNode.get(selected.id)?.description}</p>
      {path?.pathId && <section><h3>小练习</h3>
        <CourseExercise title={path.title || "小练习"} required={path.required !== false} added={false}
          started={!!path.started} done={!!path.facts?.find(p=>p.id===path.pathId)?.complete}
          reason={path.issue ? "练习暂不可用" : undefined}
          onOpen={()=>onStart(actionFor(selected))}/>
      </section>}
      {!!list.length && <section><h3>实践任务</h3>{list.map(task =>
        <button className="cr-link" key={task.id} disabled={task.status==="locked"} onClick={()=>onStart(actionFor(task))}>
          <NotebookPen size={16}/><span>{task.title}<small>{task.status==="locked" ? assignmentByStepId.get(task.id)?.eligibility.reason : task.stateLabel}</small></span><ChevronRight size={14}/>
        </button>)}</section>}
      </>}
    </article>
    <NextPoint steps={points} selected={selected} open={point=>nav.go({point},true)}/>
  </div>;
}
