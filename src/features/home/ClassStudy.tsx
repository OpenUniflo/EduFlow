import { lazy, Suspense } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { CourseExercise, CourseNodeReading } from "@/features/course/classroom/CourseNodeReading";
import { ReadingConfirmation } from "@/features/course/classroom/ReadingConfirmation";
import { privateDraftKey, usePracticePreview } from "@/features/course/classroom/practicePreviewContext";
import { practicePosition, TaskAccessCheck } from "@/features/course/classroom/TaskRound";
import { createMicroLearningNavigation } from "@/features/learning/micro/microLearning";
import { learningOrigin } from "@/features/learning/progress/useLearningReturn";
import { Button } from "@/shared/ui/Button";
import type { ClassRoute } from "./useClassRoute";
import { classStudyPlan } from "@/features/course/classroom/classStudyPlan";
import { PointTrail } from "@/features/course/path/PointTrail";
import type { StudyNavigation } from "./useStudyPane";
import { NextPoint } from "@/features/course/path/NextPoint";

const StudentTask = lazy(() => import("@/features/course/classroom/StudentWork").then(m => ({default:m.StudentTask})));
const PrivateTask = lazy(() => import("@/features/course/classroom/PracticePreview"));
const Exercise = lazy(() => import("@/features/course/authoring/DraftMicroPreview").then(m => ({default:m.ExerciseTrial})));

type Granted = Extract<ClassRoute, {tasksOnly:false}>;
type Stop = Omit<Granted["steps"][number],"href">;
export function ClassStudy({ owner, route, nav }: { owner:string; route:Granted; nav:StudyNavigation }) {
  const { grant, edition, practice, steps, recommendation } = route;
  const preview = usePracticePreview();
  const navigate = useNavigate();
  const location = useLocation();
  const { page, go, back } = nav;
  const {taskStates,independent,paths,exercises,blocked,taskAt,remember,exercise,current,practiceId,taskAction,resumeLabel,points,draftFor}
    = classStudyPlan(owner,grant,edition,practice,preview,recommendation,steps);
  function openPoint(point:string, replace = false) {
    go({point}, replace);
  }
  function openTask(step:Stop, id:string) {
    const task = taskAt(step,id);
    if (!task) return;
    const target = {point:step.id, activity:"task" as const, id, binding:task.binding};
    if (go(target) && task.issued?.status !== "done") remember(target);
  }
  function openExercise(step:Stop, path:typeof paths[number]) {
    if (blocked(step) || !path.available) return;
    const target = {point:step.id, activity:"exercise" as const, id:path.id, binding:String(path.revision)};
    if (path.trial) {
      if (go(target)) remember(target);
      return;
    }
    const entry = createMicroLearningNavigation(step.nodeId, {pathId:path.id,courseId:grant.courseId,classAccessId:grant.id,
      revision:path.revision,returnTo:location.pathname+location.search+location.hash});
    navigate(entry.to,{state:{...entry.state,learningOrigin:learningOrigin(entry.state.returnTo),
      returnState:location.state,reviewPathId:path.completedAt!==undefined ? path.id : undefined}});
  }

  const selected = steps.find(step => step.id === page?.point);
  function body() {
    if (!page) return <PointTrail points={points} current={current?.id} label={resumeLabel} open={openPoint} resume={() => {
      if (!current) return;
      if (exercise) openExercise(current,exercise);
      else if (practiceId && taskAt(current,practiceId)) openTask(current,practiceId);
      else openPoint(current.id);
    }}/>;
    if (!selected) return <Unavailable back={back}/>;
    const { place, nodeId } = selected;
    const group = exercises(selected);
    const locked = blocked(selected);
    const position = practicePosition(place,place.node.title);
    if (page.activity === "exercise") {
      const path = group.find(path => path.id === page.id && path.available && path.trial && String(path.revision) === page.binding);
      if (!path?.trial || locked) return <Unavailable back={back}/>;
      const draft = draftFor(nodeId,path.id,path.revision);
      return <Exercise path={path.trial} back={back} student drawer={{draft,finish:()=>{remember();back();}}}/>;
    }
    if (page.activity === "task") {
      if (locked) return <Unavailable back={back}/>;
      const row = page.id && taskAt(selected,page.id);
      if (!row || row.binding !== page.binding) return <Unavailable back={back}/>;
      if (row.personal) return <PrivateTask panel className={grant.className} position={position}
        practice={row.personal} close={back} draftKey={privateDraftKey(owner,grant.courseId,grant.revision,row.binding,grant.id)}/>;
      return <StudentTask owner={owner} deliveryId={row.binding} close={back}/>;
    }
    return <div className="ef-study-content">
      <CourseNodeReading map={edition.map} node={place.node} chapterId={place.chapterId} lessonTitle={place.lessonTitle}
        restricted={locked} taskAction={selected.id===current?.id ? taskAction : undefined} progress={selected.stateLabel} taskStates={taskStates} independent={independent}
        taskTitles={new Map([...practice.byId].map(([id,s])=>[id,s.title]))}
        milestones={preview?.milestones?.read(grant.courseId,grant.revision,grant.classId)}
        openNode={id=>{const other=steps.find(s=>s.nodeId===id);if(other)openPoint(other.id,true);}}
        openTask={id=>openTask(selected,id)}
        notices={locked && <p>请先完成前置学习点。</p>}
        readingConfirmation={<ReadingConfirmation accessId={grant.id} pointId={nodeId} minimum={place.node.minimumReadingSeconds??0}
          locked={locked} done={grant.readings?.[nodeId] !== undefined}/>}
        activities={group.length > 0 && <section><h3>小练习</h3>{group.map(path=>
          <CourseExercise key={path.id} title={path.title} added={!!path.sourceCourseId} questions={path.count}
            required={path.required} done={path.completedAt!==undefined}
            action={exercise?.id === path.id && current?.id===selected.id ? "继续练习" : undefined}
            started={!!path.started}
            reason={!path.available?"练习版本暂不可用，请联系教师核对。":locked?"请先完成前置要求。":undefined}
            onOpen={()=>openExercise(selected,path)}/>)}</section>}/>
      <NextPoint steps={steps} selected={selected} open={id=>openPoint(id,true)}/>
    </div>;
  }
  return <TaskAccessCheck checking={route.checking}><Suspense fallback={<p role="status">正在读取学习内容…</p>}>{body()}</Suspense></TaskAccessCheck>;
}

function Unavailable({back}:{back():void}) {
  return <div role="alert">当前内容已变更或不可访问。<Button onClick={back}>返回</Button></div>;
}
