import {userKnowledgeAccess} from "@/features/knowledge/repository/KnowledgeRepository";
import { courseMicroAsset } from "@/features/course/requiredMicro";
import { useEffect, useMemo, useState } from "react";
import { applicationServices } from "@/app/services/applicationServices";
import type { MockSession } from "@/features/auth/types";
import { resolveHomeNextStep } from "@/features/course/path/mainlineNext";
import type { NavigationPlan } from "@/shared/learning/navigation";
import { buildMyCourses, type MyCourseNextStep, type MyCourseOverview } from "./myPanelProjection";

export function useMyPanelModel(session: MockSession): { courses: MyCourseOverview[] } {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const unsubscribers = [
      applicationServices.learningProgressRepository.subscribe(() => setRevision((value) => value + 1)),
      applicationServices.userKnowledgeRepository.subscribe(() => setRevision((value) => value + 1)),
      applicationServices.microLearningRepository.subscribe(() => setRevision((value) => value + 1))
    ];
    return () => { for (const unsubscribe of unsubscribers) unsubscribe(); };
  }, []);

  const runtimes = useMemo(() => applicationServices.courseRepository.listCourseRuntimes(), [revision]);
  const records = useMemo(() => applicationServices.userKnowledgeRepository.getUserKnowledge(session.userId), [revision, session.userId]);
  const courseEntries = useMemo(() => runtimes.map((runtime) => ({
    runtime,
    state: applicationServices.learningProgressRepository.getCourseState(session.userId, runtime.course.id)
  })), [runtimes, revision, session.userId]);
  const summaries = useMemo(() => buildMyCourses({
    courses: courseEntries, records,graph:applicationServices.knowledgeRepository.getVisibleGraph(userKnowledgeAccess(session.userId)),
    microFor:(courseId,id)=>courseMicroAsset(applicationServices.microLearningRepository,courseId,id)
  }),[courseEntries,records,session.userId]);
  const courseIds = useMemo(() => summaries.map(course=>course.id), [summaries]);
  const learningCourses = useMemo(() => {
    const active=new Set(courseIds);
    return courseEntries.filter(({runtime})=>active.has(runtime.course.id));
  },[courseIds,courseEntries]);
  const key=JSON.stringify([session.userId,revision,courseIds]);
  const [inspection,setInspection]=useState<{key:string;plans:ReadonlyMap<string,NavigationPlan|null>}>();
  const decisions=inspection?.key===key ? inspection.plans : undefined;

  useEffect(() => {
    if (!courseIds.length) return;
    let live = true;
    void Promise.all(courseIds.map(async (courseId) => {
      const decision = await applicationServices.learnerStateService.inspectNavigation(courseId).catch(() => null);
      return [courseId, decision] as const;
    })).then((entries) => { if (live) setInspection({key,plans:new Map(entries)}); });
    return () => { live = false; };
  }, [key]);

  const nextStepByCourse = useMemo(() => {
    const steps = new Map<string, MyCourseNextStep>();
    for (const { runtime } of learningCourses) {
      const courseId = runtime.course.id;
      const decision = decisions?.get(courseId) ?? null;
      const validDecision = decision?.courseId === courseId ? decision : null;
      if (validDecision) {
        const action = validDecision.nextAction;
        const micro = action.resourceKind === "micro" && action.nodeId
          ? applicationServices.microLearningRepository.getPath(action.nodeId, {
              courseId,
              mode: "learn",
              ...(action.resourceId ? { pathId: action.resourceId } : {})
            })
          : undefined;
        const step = resolveHomeNextStep({
          decision: validDecision,
          runtime,
          ...(micro ? { microTitle: micro.title, microMinutes: micro.estimatedMinutes } : {})
        });
        if (step) {
          const title = step.kind === "material"
            ? runtime.materials.find((material) => material.id === action.resourceId)?.title ?? step.title
            : step.title;
          steps.set(courseId, { kind: step.kind === "practice" ? "assignment" : step.kind, title });
        }
      }
    }
    return steps;
  }, [decisions, learningCourses]);

  const courses = useMemo(() => summaries.map(course=>{
    const state=decisions?.get(course.id)?.courseStatus ?? course.courseStatus;
    return {...course,courseStatus:state,
      learned:state?.completedCount??course.learned,total:state?.requiredCount??course.total,
      nextStep:nextStepByCourse.get(course.id),unavailable:decisions?.get(course.id)===null};
  }),[summaries,nextStepByCourse,decisions]);

  return { courses };
}
