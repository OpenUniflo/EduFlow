import {courseMicroAsset} from "@/features/course/requiredMicro";
import { useClassData } from "@/features/course/classroom/client";
import { useStudentCourseCatalog } from "@/features/course/classroom/useStudentCourseCatalog";
import { withClassPoints, type ClassMapPoint } from "@/features/course/learningPoints/classMap";
import { useEffect, useMemo, useState } from "react";
import { applicationServices } from "@/app/services/applicationServices";
import type { MockSession } from "@/features/auth/types";
import { isCourseVisibleToViewer } from "@/features/course/runtime/courseVisibility";
import { useDomainGovernance } from "@/features/knowledge/domain/domainStore";
import { globalKnowledgeAccess, userKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import { buildArchiveModel, type ArchiveModel, type ArchiveNode } from "./atlasModel";
import { classroomArchiveCourses, classroomPointEntries } from "./classroomCourses";

/**
 * The Archive page's graph/model loading path, shared with the Home knowledge
 * panel so both read the same user-visible graph and learner state.
 */
export function useArchiveModelData(session: MockSession | null, refreshToken = 0) {
  const governance = useDomainGovernance();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const unsubscribers = [
      applicationServices.userKnowledgeRepository.subscribe(() => setRevision((value) => value + 1)),
      applicationServices.learningProgressRepository.subscribe(() => setRevision((value) => value + 1)),
      applicationServices.microLearningRepository.subscribe(() => setRevision((value) => value + 1))
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, []);
  const runtimes = useMemo(() => {
    try {
      return applicationServices.courseRepository.listCourseRuntimes().filter((runtime) => isCourseVisibleToViewer(runtime.course, session?.userId));
    } catch {
      return [];
    }
  }, [revision, refreshToken, session?.userId]);
  const courseStates = useMemo(() => {
    if (!session) return new Map();
    return new Map(runtimes.map((runtime) => [runtime.course.id, applicationServices.learningProgressRepository.getCourseState(session.userId, runtime.course.id)]));
  }, [refreshToken, revision, runtimes, session]);
  const granted=useClassData<{points:ClassMapPoint[];learningPoints?:boolean}>("map-points",{},refreshToken,!!session,session?.userId??"");
  const classCatalog = useStudentCourseCatalog(session, session?.role === "student");
  const classroomCourses = useMemo(() => classroomArchiveCourses(classCatalog.groups, classCatalog.counts),
    [classCatalog.groups, classCatalog.counts]);
  // Both detail hosts must match the exact class and revision. Public points
  // use the directory references, never a class inferred from the graph.
  function pointEntriesFor(node: ArchiveNode) {
    return classroomPointEntries(granted.data?.points.filter(point => point.id === node.id) ?? [],
      classroomCourses, classCatalog.counts, node.scope === "global" ? node.id : undefined);
  }
  const baseGraph = useMemo(() => session
    ? applicationServices.knowledgeRepository.getVisibleGraph(userKnowledgeAccess(session.userId))
    : applicationServices.knowledgeRepository.getVisibleGraph(globalKnowledgeAccess), [refreshToken, revision, session]);
  const graph=useMemo(()=>withClassPoints(baseGraph,granted.data?.points??[]),[baseGraph,granted.data]);
  const records = useMemo(() => session ? applicationServices.userKnowledgeRepository.getUserKnowledge(session.userId) : [], [refreshToken, revision, session]);
  const built = useMemo(() => {
    try {
      return { model: buildArchiveModel({ graph, governance, runtimes, records, courseStates,
        microFor:(courseId,nodeId)=>courseMicroAsset(applicationServices.microLearningRepository,courseId,nodeId) }) };
    } catch (error) {
      return { model: null, error };
    }
  }, [courseStates, governance, graph, records, runtimes]);
  return { classCatalog, classroomCourses, pointEntriesFor,
    mapUnavailable:!!granted.error, reloadMap:granted.reload, mapLearning:granted.data?.learningPoints===true, classPoints:granted.data?.points, governance, revision, runtimes, courseStates, graph, records, model: built.model as ArchiveModel | null, error: built.error };
}
