import { lazy, Suspense, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { CourseExercise, CourseNodeReading } from "@/features/course/classroom/CourseNodeReading";
import { ReadingConfirmation } from "@/features/course/classroom/ReadingConfirmation";
import { pointPractices, privateDraftKey, usePracticePreview } from "@/features/course/classroom/practicePreviewContext";
import { practicePosition, TaskAccessCheck } from "@/features/course/classroom/TaskRound";
import { createMicroLearningNavigation } from "@/features/learning/micro/microLearning";
import { learningOrigin } from "@/features/learning/progress/useLearningReturn";
import { Button } from "@/shared/ui/Button";
import type { ClassRoute } from "./useClassRoute";
import { PointTrail, pointSummary } from "./PointTrail";
import type { StudyNavigation, StudyTarget } from "./useStudyPane";
import { NextPoint } from "./NextPoint";

const StudentTask = lazy(() => import("@/features/course/classroom/StudentWork").then(m => ({default:m.StudentTask})));
const PrivateTask = lazy(() => import("@/features/course/classroom/PracticePreview"));
const Exercise = lazy(() => import("@/features/course/authoring/DraftMicroPreview").then(m => ({default:m.ExerciseTrial})));

type Granted = Extract<ClassRoute, {tasksOnly:false}>;
type Stop = Granted["steps"][number];
function readBookmark(key: string): StudyTarget | undefined {
  try { return JSON.parse(sessionStorage.getItem(key) || "null") ?? undefined; }
  catch { return; }
}

export function ClassStudy({ owner, route, nav }: { owner:string; route:Granted; nav:StudyNavigation }) {
  const { grant, edition, practice, steps, recommendation } = route;
  const preview = usePracticePreview();
  const navigate = useNavigate();
  const location = useLocation();
  const { page, go, back } = nav;
  const { taskStates, independent } = useMemo(() => pointPractices(owner, edition.map, grant, practice, preview),
    [owner, edition.map, grant, practice, preview]);
  const paths = useMemo(() => (grant.micro ?? []).map(path => {
    const sample = path.available ? preview?.trial?.(grant.id, path.id) : undefined;
    const trial = sample?.knowledgeId === path.pointId && sample.revision === path.revision ? sample : undefined;
    return { ...path, trial, count: trial?.units.reduce((n,u) => n + u.steps.length, 0) };
  }), [grant, preview]);
  const exercises = (step:Stop) => paths.filter(p => p.pointId === step.nodeId);
  const blocked = (step:Stop) => edition.waits?.[step.nodeId] === "prerequisite" || !!edition.blocked?.includes(step.nodeId);
  const bookmark = JSON.stringify(["home-study",owner,grant.classId,grant.courseId,grant.id,grant.revision]);
  function remember(value?:StudyTarget) {
    try {
      if (value) sessionStorage.setItem(bookmark, JSON.stringify(value));
      else sessionStorage.removeItem(bookmark);
    } catch { /* Navigation works even if tab storage is unavailable. */ }
  }
  function taskAt(step:Stop, id:string) {
    const node = step.place.node;
    if (!node.tasks.some(t => t.id === id) && !node.practiceLinks?.includes(id)) return;
    if (blocked(step)) return;
    const issued = practice.byId.get(id);
    if (issued) return { binding: issued.deliveryId, issued };
    const personal = independent.get(id);
    if (personal) return { binding:id, personal };
  }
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

  // A bookmark is a preference only. Re-resolve it against this edition and its current round.
  const saved = readBookmark(bookmark);
  const recent = steps.find(step => step.id === saved?.point && !step.learned && step.status !== "locked" && !blocked(step));
  const exercise = recent && exercises(recent).find(p => saved?.activity === "exercise" && saved.id === p.id &&
    saved.binding === String(p.revision) && p.available && p.completedAt === undefined && p.trial);
  const task = recent && saved?.activity === "task" && saved.id ? taskAt(recent, saved.id) : undefined;
  const unfinished = (deliveryId:string) => {
    const row = practice.scoped.find(d => d.id === deliveryId);
    return row && (row.latest?.withdrawn_at || row.latest?.status === "needs_revision" || (!row.latest && row.started));
  };
  const canResume = task && task.binding === saved?.binding && task.issued?.status !== "done" &&
    (task.personal || unfinished(task.binding));
  const current = (exercise || canResume ? recent : undefined) ??
    steps.find(step => step.nodeId === (recommendation?.pointId ?? edition.nextPointId) && step.status !== "locked" && !blocked(step)) ??
    steps.find(step => step.status === "current" && !blocked(step)) ??
    steps.find(step => step.status === "ready" && !blocked(step)) ?? steps.find(step => step.learned);
  const practiceId = canResume ? saved?.id : !exercise && recommendation && current?.nodeId === recommendation.pointId &&
    unfinished(recommendation.deliveryId) ? recommendation.taskId : undefined;
  const selected = steps.find(step => step.id === page?.point);
  const resumeLabel = exercise ? "继续练习" : practiceId ? (edition.returned?.includes(current?.nodeId ?? "") ? "修改提交" :
    "继续实践") :
    current?.learned ? "回顾学习" : current && edition.learning?.includes(current.nodeId) ? "继续学习" : "开始学习";

  function body() {
    if (!page) return <PointTrail points={steps.map(step => {
      const group = exercises(step);
      const questions = group.every(p => p.count) ? group.reduce((sum,p) => sum+(p.count ?? 0),0) : undefined;
      const node = step.place.node;
      const prior = blocked(step) && !grant.externalBlocks?.includes(step.nodeId) &&
        edition.map.relations?.find(edge=>edge.target===step.nodeId && edge.strength==="hard");
      const name = prior && steps.find(p=>p.nodeId===prior.source)?.title;
      return {...step, summary:name ? "先学「"+name+"」" : step.learned ? step.stateLabel : pointSummary(step,node.tasks.length,group.length,questions,
        node.readingRequired && grant.readings?.[node.id] === undefined ? "待确认阅读" : undefined)};
    })} current={current?.id} label={resumeLabel} open={openPoint} resume={() => {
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
      const draft = JSON.stringify(["home-exercise",owner,grant.id,grant.revision,nodeId,path.id,path.revision]);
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
        restricted={locked} progress={selected.stateLabel} taskStates={taskStates} independent={independent}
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
            started={path.started || (exercise?.id === path.id && recent?.id === selected.id)}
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
