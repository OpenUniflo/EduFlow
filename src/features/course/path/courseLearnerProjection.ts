import {classPointLabel} from "../classroom/courseRelease";
import {meetsAssignmentRequirement} from "@/shared/learning/assignmentCompletion";
import {accessiblePracticePoints} from "@/shared/learning/practicePlacement";
import type { CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import type { UserCourseState } from "@/features/course/types";
import type { UserKnowledgeRecord } from "@/features/profile/types";
import type { NavigationDecision } from "@/shared/learning/navigation";
import { hasStartedAssignment } from "@/shared/learning/assignmentPresentation";
import { buildFirstSegment, type AssignmentProgressStatus, type FirstSegmentMicroAsset, type FirstSegment, type LearnerEvidenceStatus } from "@/shared/learning/firstSegment";
import { firstPracticeByNode, projectRouteAssignments } from "@/shared/learning/routeAssignments";
import type { CourseAssignment } from "../types";
import type { KnowledgeGraph, KnowledgeNode } from "@/features/knowledge/types";
import { chapterDisplayNumbers } from "@/shared/learning/chapterNumbering";
import { satisfiesTeachingPrerequisite } from "@/shared/learning/teachingPrerequisites";

export type HomeMicroAsset = FirstSegmentMicroAsset;

export type CourseChapterGroup = {
  id: string;
  title: string;
  order: number;
  /** One-based presentation ordinal; `order` remains persisted curriculum data. */
  displayNumber: number;
  nodeIds: string[];
  microCount: number;
  learnedCount: number;
};

export type HomeCourseProjection = {
  orderedNodeIds: string[];
  pointStates?:ReadonlyMap<string,{complete:boolean;optional:boolean;inProgress:boolean;label:string}>;
  segment: FirstSegment;
  routeStatus: "not_started" | "in_progress" | "completed";
  chapters: CourseChapterGroup[];
  microByNode: ReadonlyMap<string, HomeMicroAsset>;
  courseId: string;
  assignments: ReturnType<typeof projectRouteAssignments<{
    assignmentId: string; title: string; order: number; estimatedMinutes?: number; assignment: CourseAssignment;
  }>>;
  detailsByNode: ReadonlyMap<string, Pick<KnowledgeNode, "description">>;
  prerequisitesByNode: ReadonlyMap<string, readonly string[]>;
  routeResources: ReadonlyMap<string, { materialId: string; segmentId?: string }>;
  titleByNode: ReadonlyMap<string, string>;
  knowledgeStatusByNode: ReadonlyMap<string, LearnerEvidenceStatus>;
  currentChapterId?: string;
  currentChapterTitle?: string;
};

/** Canonical Course presentation order: Lesson order, coverage order, stable id. */
export function orderedCourseNodeIds(runtime: CourseRuntimeData): string[] {
  const lessonOrder = new Map(runtime.lessons.map((lesson) => [lesson.id, lesson.order]));
  const ordered = [...runtime.curriculumCoverages]
    .sort((left, right) => (lessonOrder.get(left.lessonId) ?? Number.MAX_SAFE_INTEGER) - (lessonOrder.get(right.lessonId) ?? Number.MAX_SAFE_INTEGER)
      || left.order - right.order
      || left.nodeId.localeCompare(right.nodeId))
    .map((coverage) => coverage.nodeId);
  return [...new Set(ordered)];
}

export function chapterForNode(runtime: CourseRuntimeData, nodeId: string) {
  const coverage = runtime.curriculumCoverages.find((item) => item.nodeId === nodeId);
  const lesson = coverage ? runtime.lessons.find((item) => item.id === coverage.lessonId) : undefined;
  return lesson ? runtime.chapters.find((item) => item.id === lesson.chapterId) : undefined;
}

/** One course-scoped projection for the route, My and Atlas. Never write the
 * resulting completed IDs back to the shared knowledge repository. */
export function projectCourseProgress(input: {
  runtime: CourseRuntimeData;
  records: readonly UserKnowledgeRecord[];
  courseState?: UserCourseState;
  microFor?(nodeId: string): HomeMicroAsset | undefined;
  graph?: KnowledgeGraph;
}) {
  const orderedNodeIds = orderedCourseNodeIds(input.runtime);
  const statusByNode = new Map(input.records.map((record) => [record.nodeId, record.status as LearnerEvidenceStatus]));
  const assignmentStatus = new Map<string, AssignmentProgressStatus>();
  for (const [assignmentId, state] of Object.entries(input.courseState?.assignmentStates ?? {})) {
    const status = state?.status;
    if (status) assignmentStatus.set(assignmentId, status as AssignmentProgressStatus);
  }
  const microByNode = new Map<string, HomeMicroAsset>();
  for (const nodeId of orderedNodeIds) {
    const asset = input.microFor?.(nodeId);
    if (asset) microByNode.set(nodeId, asset);
  }
  const assignments = projectRouteAssignments({
    orderedNodeIds,
    pendingMicroNodes:new Set([...microByNode].filter(([,m])=>m.pendingRequired).map(([id])=>id)),
    accessiblePoints: input.graph && accessiblePracticePoints(orderedNodeIds,statusByNode,
      input.graph.edges.flatMap(e=>e.relation==="prerequisite" && !e.teachingExcludedCourseIds?.includes(input.runtime.course.id)?[e]:[])),
    assignments: input.runtime.assignments.map((assignment) => ({
      assignmentId: assignment.id, title: assignment.title, order: assignment.order,
      estimatedMinutes: assignment.estimatedMinutes, pointPlacement:assignment.pointPlacement, completionCriterion:assignment.completionCriterion, assignment
    })),
    coverages: input.runtime.assignmentCoverages,
    dependencies: input.runtime.assignmentDependencies,
    knowledgeStatuses: statusByNode,
    assignmentStatuses: assignmentStatus,
    published: input.runtime.course.lifecycle === "published"
  });
  // The first segment ends at the first assignment. The route spans the entire Course.
  const started = orderedNodeIds.some((id) => {
    const status = statusByNode.get(id);
    return status !== undefined && status !== "explore";
  }) || assignments.some(({ status }) => hasStartedAssignment(status));
  // Practice-only completion belongs to this course. Do not fabricate a learned
  // status on the shared graph, or count it as a substitute for a required Micro.
  const byPoint=new Map<string,typeof assignments>();
  for(const task of assignments) for(const id of task.nodeIds) {
    const list=byPoint.get(id)??[];
    // The course needs the task once, but only its required placements gate a point.
    const required=task.pointPlacement?.required ?? input.runtime.assignmentCoverages.some(
      link=>link.assignmentId===task.assignmentId && link.nodeId===id && link.required);
    list.push({...task,required});
    byPoint.set(id,list);
  }
  const done=(a:typeof assignments[number])=>meetsAssignmentRequirement(a.status,a.completionCriterion);
  const requiredNodeIds=orderedNodeIds.filter(id=>
    microByNode.get(id)?.required!==false || byPoint.get(id)?.some(a=>a.required));
  const pointComplete=(id:string)=>{
    const micro=microByNode.get(id);
    if(micro?.pendingRequired)return false;
    const items=byPoint.get(id)??[];
    const practiceOnly=items.length>0 && items.every(a=>a.pointPlacement?.nodeId===id) && (!micro || micro.required===false);
    const learned=(micro?.required===true && micro.pendingRequired===false) || satisfiesTeachingPrerequisite(statusByNode.get(id));
    return (learned || (practiceOnly && items.some(done))) && items.every(a=>!a.required || done(a));
  };
  const completedIds=new Set(requiredNodeIds.filter(pointComplete));
  const requiredSet=new Set(requiredNodeIds);
  const pointStates=new Map(orderedNodeIds.map(id=>{
    const status=statusByNode.get(id);
    const complete=completedIds.has(id);
    const optional=!requiredSet.has(id);
    const micro=microByNode.get(id);
    const acquired=satisfiesTeachingPrerequisite(status);
    const items=byPoint.get(id)??[];
    const missing=items.filter(task=>task.required && !done(task));
    const label=classPointLabel({
      learned:complete?[id]:[],optional:optional?[id]:[],
      baseMastered:status==="mastered"?[id]:[],
      returned:missing.some(task=>task.status==="needs_revision")?[id]:[],
      awaitingReview:missing.some(task=>task.status==="submitted")?[id]:[],
      microDue:acquired && micro?.pendingRequired?[id]:[],
      practiceDue:missing.length && (acquired || (micro?.required && micro.pendingRequired===false))?[id]:[],
      learning:status==="learning" || items.some(task=>hasStartedAssignment(task.status))?[id]:[],
    },id);
    const inProgress=!optional && !complete && (acquired || status==="learning"
      || (micro?.required && micro.pendingRequired===false) || items.some(task=>hasStartedAssignment(task.status)));
    return [id,{complete,optional,label,inProgress}] as const;
  }));
  const complete = (started || completedIds.size>0) && requiredNodeIds.length>0 && completedIds.size===requiredNodeIds.length
    && assignments.every(a=>done(a) || (!a.required && !!(a.pointPlacement || a.completionCriterion)));

  return { orderedNodeIds, requiredNodeIds, pointStates, completedIds, assignments, microByNode, assignmentStatus, statusByNode, started, complete };
}

export function buildHomeCourseProjection(input: {
  runtime: CourseRuntimeData;
  records: readonly UserKnowledgeRecord[];
  courseState: UserCourseState;
  decision?: NavigationDecision | null;
  microFor(nodeId: string): HomeMicroAsset | undefined;
  titleFor?(nodeId: string): string | undefined;
  graph?: KnowledgeGraph;
}): HomeCourseProjection {
  const {orderedNodeIds,pointStates,completedIds,assignments,microByNode,assignmentStatus,statusByNode,started,complete}=projectCourseProgress(input);
  const segment = buildFirstSegment({
    orderedNodeIds,
    microByNode,
    practiceByNode: firstPracticeByNode(assignments),
    knowledgeStatusByNode: statusByNode,
    assignmentStatusByAssignment: assignmentStatus
  });
  const routeResources = new Map<string, { materialId: string; segmentId?: string }>();
  for (const { assignment } of assignments) {
    const resource = assignment.routePresentation;
    const material = input.runtime.materials.find((item) => item.id === resource?.materialId);
    if (material && (!resource?.segmentId || material.segments.some((segment) => segment.id === resource.segmentId))) {
      routeResources.set(assignment.id, { materialId: material.id, segmentId: resource?.segmentId });
    }
  }
  const displayNumberById = chapterDisplayNumbers(input.runtime.chapters);
  const chapters = [...input.runtime.chapters].sort((left, right) => left.order - right.order).map((chapter): CourseChapterGroup => {
    const nodeIds = orderedNodeIds.filter((nodeId) => chapterForNode(input.runtime, nodeId)?.id === chapter.id);
    return {
      id: chapter.id,
      title: chapter.title,
      order: chapter.order,
      displayNumber: displayNumberById.get(chapter.id) ?? 0,
      nodeIds,
      microCount: nodeIds.filter((nodeId) => microByNode.has(nodeId)).length,
      learnedCount: nodeIds.filter(id=>completedIds.has(id)).length
    };
  });
  const nextNodeId = input.decision?.nextAction.nodeId;
  const current = nextNodeId ? chapterForNode(input.runtime, nextNodeId) : chapters.find(chapter=>chapter.nodeIds.some(id=>!pointStates.get(id)?.optional && !completedIds.has(id)));
  const titleByNode = new Map(orderedNodeIds.map((nodeId) => [nodeId, microByNode.get(nodeId)?.title ?? input.titleFor?.(nodeId) ?? nodeId]));
  const prerequisitesByNode = new Map<string, string[]>();
  for (const edge of input.graph?.edges ?? []) {
    if (edge.relation !== "prerequisite" || edge.teachingExcludedCourseIds?.includes(input.runtime.course.id)) continue;
    const sources = prerequisitesByNode.get(edge.target) ?? [];
    sources.push(edge.source);
    prerequisitesByNode.set(edge.target, sources);
  }
  return {
    orderedNodeIds,
    pointStates,
    segment,
    routeStatus: complete ? "completed" : started ? "in_progress" : "not_started",
    chapters,
    microByNode,
    courseId: input.runtime.course.id,
    assignments,
    detailsByNode: new Map(input.graph?.nodes.map((node) => [node.id, node])),
    prerequisitesByNode,
    routeResources,
    titleByNode,
    knowledgeStatusByNode: statusByNode,
    ...(current ? { currentChapterId: current.id, currentChapterTitle: current.title } : {})
  };
}
