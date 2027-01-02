import type { HomeCourseProjection } from "@/features/course/path/courseLearnerProjection";
import { useCourseRouteSteps, type CourseRouteStepAction } from "@/features/course/path/CourseRoutePanel";
import type { NavigationDecision } from "@/shared/learning/navigation";
import { hasPlatformDraft, usePracticePreview } from "@/features/course/classroom/practicePreviewContext";
import { ActivityCue, CourseExercise } from "@/features/course/classroom/CourseNodeReading";
import { NotebookPen } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import type { RouteContinuation } from "./HomeRoutePanel";
import { NextPoint } from "@/features/course/path/NextPoint";
import { PointTrail } from "@/features/course/path/PointTrail";
import type { StudyNavigation } from "./useStudyPane";

export function CourseStudy({owner,projection,decision,nav,focusNodeId,onStart,continuation}:{
  owner:string;projection:HomeCourseProjection;decision?:NavigationDecision|null;nav:StudyNavigation;
  continuation?:RouteContinuation;focusNodeId?:string;onStart(action:CourseRouteStepAction):void;
}) {
  const {steps:points,tasks,actionFor,assignmentByStepId} = useCourseRouteSteps(projection,decision);
  const at = (point:typeof points[number]) => tasks.filter(task => task.chapterId===point.chapterId && assignmentByStepId.get(task.id)?.nodeId === point.nodeId);
  const preview = usePracticePreview();
  const draftTask = preview && tasks.find(step => {
    const row = assignmentByStepId.get(step.id);
    return row && hasPlatformDraft(preview,owner,projection.courseId,projection.revision,row) &&
      points.some(point => point.nodeId === row.nodeId && point.status !== "locked" && point.chapterId===step.chapterId);
  });
  const currentTask = draftTask ?? tasks.find(task => task.status === "current");
  const current = points.find(p => p.chapterId === currentTask?.chapterId && p.nodeId === (currentTask && assignmentByStepId.get(currentTask.id)?.nodeId)) ??
    points.find(p => p.status === "current") ?? points.find(p => p.status === "ready") ?? points.find(p => p.learned);
  const startedTask=draftTask || currentTask && assignmentByStepId.get(currentTask.id)?.status==="started";
  const activeExercise=current && !current.learned && !currentTask && projection.microByNode.get(current.nodeId)?.started;
  const selected = points.find(p => p.id === nav.page?.point);
  if (!nav.page) return <PointTrail points={points} current={current?.id} focusNodeId={focusNodeId}
    label={currentTask ? startedTask ? "继续实践":"开始实践" : current?.learned ? "回顾学习" : activeExercise ? "继续练习" : projection.pointStates?.get(current?.nodeId??"")?.inProgress ? "继续学习" : "开始学习"}
    open={point => nav.go({point})} resume={()=>{
      if (draftTask) onStart(actionFor(draftTask));
      else if (continuation?.run && (!projection.courseStatus || projection.courseStatus.state==="open")) continuation.run();
      else if (currentTask) onStart(actionFor(currentTask));
      else if (current && projection.microByNode.get(current.nodeId)?.started && current.status !== "locked") onStart(actionFor(current));
      else if (current) nav.go({point:current.id});
    }}/>;
  if (!selected) return <Button onClick={nav.back}>返回路线</Button>;
  const path = projection.microByNode.get(selected.nodeId);
  const list = at(selected);
  return <div className="ef-study-content">
    <article className="course-reading">
      <div className="cr-eyebrow">第 {selected.chapterNumber} 章 · {selected.chapterTitle}</div>
      <h2>{selected.title}</h2><small>{selected.stateLabel}</small>
      {selected.status==="locked" ? <p>请先完成前置学习。</p> : <>
      <p className="ct-read">{projection.detailsByNode.get(selected.nodeId)?.description}</p>
      {path?.pathId && <section><h3>小练习</h3>
        <CourseExercise title={path.title || "小练习"} required={path.required !== false} added={false}
          action={activeExercise && selected.id===current?.id?"继续练习":undefined} started={!!path.started} done={!!path.facts?.find(p=>p.id===path.pathId)?.complete}
          reason={path.issue ? "练习暂不可用" : undefined}
          onOpen={()=>onStart(actionFor(selected))}/>
      </section>}
      {!!list.length && <section><h3>实践任务</h3>{list.map(task =>
        <button className="cr-link" key={task.id} disabled={task.status==="locked"} onClick={()=>onStart(actionFor(task))}>
          <NotebookPen size={16}/><span>{task.title}<small>{task.status==="locked" ? assignmentByStepId.get(task.id)?.eligibility.reason : task.stateLabel}</small></span><ActivityCue label={task===currentTask && startedTask?"继续实践":undefined}/>
        </button>)}</section>}
      </>}
    </article>
    <NextPoint steps={points} selected={selected} open={point=>nav.go({point},true)}/>
  </div>;
}
