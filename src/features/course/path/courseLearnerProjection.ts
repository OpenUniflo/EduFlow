import {curriculumLocations} from "@/shared/learning/courseLocations";
import {coursePlacements} from "../classroom/coursePlacements";
import {courseFrontier,pointAction,courseStatus,type CourseStatus,type CourseWait} from "@/shared/learning/courseFrontier";
import {classPointLabel} from "../classroom/courseRelease";
import {practiceCriterion,practiceStatus} from "@/shared/learning/assignmentCompletion";
import {coursePositions,positionReadings,pointTimes} from "@/features/learning/state/pointProgress";
import { editionGraph, type CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import type { UserCourseState } from "@/features/course/types";
import type { UserKnowledgeRecord } from "@/features/profile/types";
import type { NavigationPlan } from "@/shared/learning/navigation";
import { buildFirstSegment, type AssignmentProgressStatus, type FirstSegmentMicroAsset, type FirstSegment, type LearnerEvidenceStatus } from "@/shared/learning/firstSegment";
import { firstPracticeByNode, projectRouteAssignments } from "@/shared/learning/routeAssignments";
import type { CourseAssignment } from "../types";
import type { KnowledgeGraph, KnowledgeNode } from "@/features/knowledge/types";
import { chapterDisplayNumbers } from "@/shared/learning/chapterNumbering";

export type HomeMicroAsset = FirstSegmentMicroAsset & {facts?:readonly import("../../learning/state/pointProgress").PathFact[]};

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
  revision?: string;
  orderedNodeIds: string[];
  nextPoint?:{id:string;taskId?:string};
  courseStatus?:CourseStatus;
  pointStates?:ReadonlyMap<string,{complete:boolean;optional:boolean;inProgress:boolean;label:string;wait?:CourseWait}>;
  segment: FirstSegment;
  routeStatus: "not_started" | "in_progress" | "completed";
  chapters: CourseChapterGroup[];
  microByNode: ReadonlyMap<string, HomeMicroAsset>;
  courseId: string;
  assignments: ReturnType<typeof projectRouteAssignments<{
    assignmentId: string; title: string; order: number; estimatedMinutes?: number; assignment: CourseAssignment; completionCriterion?:CourseAssignment["completionCriterion"];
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

/** First occurrence retains old point links. Further chapters have distinct view identities. */
export function routePointId(chapters:readonly CourseChapterGroup[],chapter:CourseChapterGroup,nodeId:string) {
  return chapters.find(item=>item.nodeIds.includes(nodeId))===chapter ? nodeId : JSON.stringify([nodeId,chapter.id]);
}

function chapterIndex(runtime:CourseRuntimeData) {
  const rows=runtime.editionMap?
    coursePlacements(runtime.editionMap).map(p=>({pointId:p.node.id,chapterId:p.chapterId})):curriculumLocations(runtime);
  const chapters=new Map<string,Set<string>>();
  for(const {chapterId,pointId} of rows){
    const group=chapters.get(chapterId)??new Set<string>();
    group.add(pointId);
    chapters.set(chapterId,group);
  }
  return chapters;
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
  const defined=new Map(input.runtime.assignments.map(task=>[task.id,task.completionCriterion]));
  const assignmentStates=input.courseState?.assignmentStates ?? {};
  for (const [assignmentId, state] of Object.entries(assignmentStates)) {
    const status = practiceStatus(state,input.runtime.revision,defined.get(assignmentId));
    if (status) assignmentStatus.set(assignmentId, status as AssignmentProgressStatus);
  }
  const microByNode = new Map<string, HomeMicroAsset>();
  for (const nodeId of orderedNodeIds) {
    const asset = input.microFor?.(nodeId);
    if (asset) microByNode.set(nodeId, asset);
  }
  const grant=input.courseState?.readingResults;
  const scope = coursePositions({
    grantedAt:grant?.grantedAt && grant.revision===input.runtime.revision?Date.parse(grant.grantedAt):undefined,
    actor:input.courseState?.userId,release:input.runtime.course.id,revision:input.runtime.revision,
    targetKnowledge:input.runtime.targetKnowledge,editionMap:input.runtime.editionMap,
    taskFacts:assignmentStates,readingDates:input.courseState?.readingResults?.points,
    readings:positionReadings(input.runtime.editionMap,input.runtime.revision,input.courseState?.readingResults),
    ids:orderedNodeIds, knowledge:statusByNode, micro:microByNode, statuses:assignmentStatus,
    assignments:input.runtime.assignments, coverages:input.runtime.assignmentCoverages,
    edges:(input.graph && editionGraph(input.runtime,input.graph))?.edges.flatMap(e=>e.relation==="prerequisite" && !e.teachingExcludedCourseIds?.includes(input.runtime.course.id)?[e]:[]) ?? input.runtime.editionMap?.relations ?? [],
  });
  const assignments = projectRouteAssignments({
    orderedNodeIds,
    pendingMicroNodes:new Set([...microByNode].filter(([,m])=>m.pendingRequired).map(([id])=>id)),
    accessiblePoints:scope.accessible,
    assignments: input.runtime.assignments.map((assignment) => ({
      assignmentId: assignment.id, title: assignment.title, order: assignment.order,
      estimatedMinutes: assignment.estimatedMinutes, pointPlacement:assignment.pointPlacement, completionCriterion:practiceCriterion(assignment.completionCriterion,assignmentStates[assignment.id]), assignment
    })),
    coverages: input.runtime.assignmentCoverages,
    dependencies: input.runtime.assignmentDependencies,
    knowledgeStatuses: statusByNode,
    assignmentStatuses: assignmentStatus,
    published: input.runtime.course.lifecycle === "published"
  });
  const requiredNodeIds=orderedNodeIds.filter(id=>!scope.positions.get(id)?.optional);
  const completedIds=scope.completed;
  const pointStates=new Map(orderedNodeIds.map(id=>{
    const position=scope.positions.get(id)!;
    const {optional,inProgress}=position;
    const complete=completedIds.has(id);
    const {taskId,wait}=pointAction(position,scope.blocked.has(id),assignments);
    const label=classPointLabel({
      waits:wait?{[id]:wait}:{},
      learned:complete?[id]:[],optional:optional?[id]:[],
      blocked:scope.blocked.has(id)?[id]:[],
      baseMastered:statusByNode.get(id)==="mastered"?[id]:[],
      returned:position.returned?[id]:[],
      awaitingReview:position.review?[id]:[],
      microDue:position.originalComplete && position.microDue?[id]:[],
      practiceDue:position.practiceDue?[id]:[],
      learning:inProgress?[id]:[],
    },id);
    return [id,{complete,optional,label,inProgress,wait,times:pointTimes(position),taskId}] as const;
  }));
  const frontier=courseFrontier(orderedNodeIds.map(id=>({id,...pointStates.get(id)!})));
  const {started,complete}=frontier;
  return { frontier, orderedNodeIds, requiredNodeIds, pointStates, completedIds, assignments, microByNode, assignmentStatus, statusByNode, started, complete };
}

export function buildHomeCourseProjection(input: {
  runtime: CourseRuntimeData;
  records: readonly UserKnowledgeRecord[];
  courseState: UserCourseState;
  decision?: NavigationPlan | null;
  microFor(nodeId: string): HomeMicroAsset | undefined;
  titleFor?(nodeId: string): string | undefined;
  graph?: KnowledgeGraph;
}): HomeCourseProjection {
  const {frontier,orderedNodeIds,pointStates,completedIds,assignments,microByNode,assignmentStatus,statusByNode,started,complete}=projectCourseProgress(input);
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
  const placements=chapterIndex(input.runtime);
  const chapters = [...input.runtime.chapters].sort((left, right) => left.order - right.order).map((chapter): CourseChapterGroup => {
    const nodeIds = orderedNodeIds.filter(nodeId=>placements.get(chapter.id)?.has(nodeId));
    return {
      id: chapter.id,
      title: chapter.title,
      order: chapter.order,
      displayNumber: displayNumberById.get(chapter.id) ?? 0,
      nodeIds,
      microCount: nodeIds.filter((nodeId) => {
        const asset=microByNode.get(nodeId);
        return asset?.pathId || asset?.facts?.some(path=>path.required && path.complete);
      }).length,
      learnedCount: nodeIds.filter(id=>completedIds.has(id)).length
    };
  });
  const suggested=input.decision?.nextAction.nodeId;
  const nextNodeId=input.decision ? suggested : frontier.current?.id;
  const possible=nextNodeId?chapters.filter(ch=>ch.nodeIds.includes(nextNodeId)):[];
  const current=possible.length===1?possible[0]:undefined;
  const titles = new Map(input.graph?.nodes.map(node=>[node.id,node.title]));
  const titleByNode = new Map(orderedNodeIds.map((nodeId) => [nodeId, input.titleFor?.(nodeId) ?? titles.get(nodeId) ?? microByNode.get(nodeId)?.title ?? nodeId]));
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
    nextPoint:frontier.current,
    courseStatus:input.decision?.courseStatus??courseStatus(frontier),
    segment,
    routeStatus: complete ? "completed" : started ? "in_progress" : "not_started",
    chapters,
    microByNode,
    courseId: input.runtime.course.id,
    revision: input.runtime.revision,
    assignments,
    detailsByNode: new Map(input.graph?.nodes.map((node) => [node.id, node])),
    prerequisitesByNode,
    routeResources,
    titleByNode,
    knowledgeStatusByNode: statusByNode,
    ...(current ? { currentChapterId: current.id, currentChapterTitle: current.title } : {})
  };
}
