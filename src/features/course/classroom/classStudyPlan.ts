import { classPointLabel, type ClassPointSummary, type CourseAccess } from "./courseRelease";
import type { ClassCourseMap } from "./courseMap";
import { coursePlacements } from "./coursePlacements";
import { courseStops } from "./courseStops";
import type { StudentPractice } from "./studentPractice";
import type { ClassNextPractice } from "./classNextPractice";
import { pointPractices, hasPrivateDraft, type PracticePreviewSource } from "./practicePreviewContext";
import { pointSummary } from "../path/PointTrail";

type Edition = Partial<ClassPointSummary> & { map:ClassCourseMap; revision:number };
export type StudyTarget = { point:string; activity?:"task"|"exercise"; id?:string; binding?:string };
type Stop = ReturnType<typeof classStudySteps>[number];

export function classStudySteps(edition: Edition) {
  const optional = new Set(edition.optional);
  const route = courseStops(edition.map, new Set(edition.learned), "learner", undefined,
    new Set(edition.learning), true, optional, edition.waits ?? {});
  const locations = new Map(coursePlacements(edition.map).map(place => [place.viewId, place]));
  return route.placements.map(step => ({
    ...step, place: locations.get(step.id)!,
    stateLabel: classPointLabel(edition, step.nodeId)
  }));
}

export function classPointSummary(step:Parameters<typeof pointSummary>[0], practice:number,
    group:readonly {count?:number}[], fallback?:string) {
  const questions=group.every(p=>p.count) ? group.reduce((sum,p)=>sum+(p.count??0),0) : undefined;
  return pointSummary(step,practice,group.length,questions,fallback);
}

function readBookmark(key: string): StudyTarget | undefined {
  try { return JSON.parse(sessionStorage.getItem(key) || "null") ?? undefined; }
  catch { return; }
}

function hasDraft(key:string) {
  try { return !!sessionStorage.getItem(key); } catch { return false; }
}

export function classStudyPlan(owner:string, grant:CourseAccess, edition:Edition, practice:StudentPractice,
    preview:PracticePreviewSource|undefined, recommendation:ClassNextPractice|undefined, steps=classStudySteps(edition)) {
  const draftFor=(nodeId:string,id:string,revision:number)=>JSON.stringify(["home-exercise",owner,grant.id,grant.revision,nodeId,id,revision]);
  const { taskStates, independent } = pointPractices(owner, edition.map, grant, practice, preview);
  const paths = (grant.micro ?? []).map(path => {
    const sample = path.available ? preview?.trial?.(grant.id, path.id) : undefined;
    const trial = sample?.knowledgeId === path.pointId && sample.revision === path.revision ? sample : undefined;
    return { ...path, trial, count: trial?.units.reduce((n,u) => n + u.steps.length, 0) };
  });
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
  // A bookmark is a preference only. Re-resolve it against this edition and its current round.
  const saved = readBookmark(bookmark);
  const recent = steps.find(step => step.id === saved?.point && !step.learned && step.status !== "locked" && !blocked(step));
  const exercise = recent && exercises(recent).find(p => saved?.activity === "exercise" && saved.id === p.id &&
    saved.binding === String(p.revision) && p.available && p.completedAt === undefined && p.trial && hasDraft(draftFor(recent.nodeId,p.id,p.revision)));
  const task = recent && saved?.activity === "task" && saved.id ? taskAt(recent, saved.id) : undefined;
  const unfinished = (deliveryId:string) => {
    const row = practice.scoped.find(d => d.id === deliveryId);
    return row && (row.latest?.withdrawn_at || row.latest?.status === "needs_revision" || (!row.latest && row.started));
  };
  const canResume = task && task.binding === saved?.binding && task.issued?.status !== "done" &&
    (task.personal ? hasPrivateDraft(owner,grant.courseId,grant.revision,task.binding,grant.id) : unfinished(task.binding));
  const current = (exercise || canResume ? recent : undefined) ??
    steps.find(step => step.nodeId === (recommendation?.pointId ?? edition.nextPointId) && step.status !== "locked" && !blocked(step)) ??
    steps.find(step => step.status === "current" && !blocked(step)) ??
    steps.find(step => step.status === "ready" && !blocked(step)) ?? steps.find(step => step.learned);
  const practiceId = canResume ? saved?.id : !exercise && recommendation && current?.nodeId === recommendation.pointId &&
    unfinished(recommendation.deliveryId) ? recommendation.taskId : undefined;
  const resumeLabel = exercise ? "继续练习" : practiceId ? (practice.scoped.some(row=>row.id===practice.byId.get(practiceId)?.deliveryId && row.latest?.status==="needs_revision" && !row.latest.withdrawn_at) ? "修改提交" :
    "继续实践") :
    current?.learned ? "回顾学习" : current && edition.learning?.includes(current.nodeId) ? "继续学习" : "开始学习";

  const points = steps.map(step => {
      const group = exercises(step);
      const node = step.place.node;
      const prior = blocked(step) && !grant.externalBlocks?.includes(step.nodeId) &&
        edition.map.relations?.find(edge=>edge.target===step.nodeId && edge.strength==="hard");
      const name = prior && steps.find(p=>p.nodeId===prior.source)?.title;
      return {...step, summary:name ? "先学「"+name+"」" : step.learned ? step.stateLabel : classPointSummary(step,node.tasks.length,group,
        node.readingRequired && grant.readings?.[node.id] === undefined ? "待确认阅读" : undefined)};
    });
  const taskAction = practiceId ? {id:practiceId,label:resumeLabel} : undefined;
  return {taskStates,independent,paths,exercises,blocked,taskAt,remember,exercise,current,practiceId,taskAction,resumeLabel,points,draftFor};
}
