import {userKnowledgeAccess} from "@/features/knowledge/repository/KnowledgeRepository";
import { courseMicroAsset } from "@/features/course/requiredMicro";
import { useEffect, useMemo, useState } from "react";
import { applicationServices } from "@/app/services/applicationServices";
import type { MockSession } from "@/features/auth/types";
import {useCourseInspections} from "@/features/course/path/useCourseInspections";
import { buildMyCourses, type MyCourseOverview } from "./myPanelProjection";

export function useMyPanelModel(session: MockSession): { courses: MyCourseOverview[]; inspecting?: boolean } {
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
  const decisions=useCourseInspections(session.userId,summaries,revision);

  const courses = useMemo(() => summaries.map(course=>{
    const state=decisions?.get(course.id)?.courseStatus ?? course.courseStatus;
    return {...course,courseStatus:state,
      learned:state?.completedCount??course.learned,total:state?.requiredCount??course.total,
      unavailable:decisions?.get(course.id)===null};
  }),[summaries,decisions]);

  return { courses, inspecting: Boolean(session.userId && summaries.length && !decisions) };
}
