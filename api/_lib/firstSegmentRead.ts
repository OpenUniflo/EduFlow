import {practiceStates,practiceFactsById} from "./platformPractice.js";
import {learnerEdition} from "./platformEdition.js";
import {planCPreview} from "./planCPreview.js";
import {readSegmentMicro} from "./segmentMicro.js";
import {practiceCriterion} from "../../src/shared/learning/assignmentCompletion.js";
import {practicePlacement} from "../../src/shared/learning/practicePlacement.js";
import {assignmentFields,allowedPracticePoints} from "./practicePlacement.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import {fetchAllNavigationRows as allRows, fetchNavigationRowsByChunks} from "./rowChunks.js";
import { buildFirstSegment, type AssignmentProgressStatus, type FirstSegment, type LearnerEvidenceStatus } from "../../src/shared/learning/firstSegment.js";

import { firstPracticeByNode, projectRouteAssignments } from "../../src/shared/learning/routeAssignments.js";

type Row = Record<string, unknown>;
const text = (row: Row, key: string) => String(row[key]);
export type CourseSegmentRead = { segment: FirstSegment; orderedNodeIds: string[]; chapterOneNodeIds: string[]; knowledgeStatusByNode: ReadonlyMap<string, LearnerEvidenceStatus> };

/**
 * Server-side read of the same data-driven first segment the UI renders. Only
 * curriculum order, real Micro/Assignment assets and the learner's own state
 * participate; no Course identity is hard-coded.
 */
export async function readCourseSegment(client: SupabaseClient, userId: string, courseId: string): Promise<CourseSegmentRead> {
  const edition=await learnerEdition(client,userId,courseId);
  const [lessons, coverages, micros, assignments, assignmentCoverages, assignmentStates, chapters, dependencies] = await Promise.all([
    edition?.content.curriculum_lessons ?? allRows(client.from("curriculum_lessons").select("id,display_order,chapter_id").eq("course_id", courseId).order("display_order").order("id"), "Segment Lesson order"),
    edition?.content.curriculum_coverages ?? allRows(client.from("curriculum_coverages").select("node_id,lesson_id,display_order").eq("course_id", courseId).order("display_order").order("id"), "Segment coverage order"),
    planCPreview() ? [] : allRows(client.from("micro_learning_paths").select("id,knowledge_id,title,estimated_minutes").eq("course_id", courseId).eq("status", "published").eq("mode", "learn").order("id"), "Segment Micro paths"),
    edition?.content.course_assignments ?? allRows(client.from("course_assignments").select(assignmentFields("id,title,estimated_minutes,display_order")).eq("course_id", courseId).order("display_order").order("id"), "Segment Assignments"),
    edition?.content.assignment_coverages ?? allRows(client.from("assignment_coverages").select("assignment_id,node_id,required").eq("course_id", courseId).order("assignment_id").order("id"), "Segment Assignment coverages"),
    practiceStates(client,userId,courseId,edition),
    edition?.content.curriculum_chapters ?? allRows(client.from("curriculum_chapters").select("id,display_order").eq("course_id", courseId).order("display_order").order("id"), "Segment chapters"),
    edition?.content.assignment_dependencies ?? allRows(client.from("assignment_dependencies").select("source_assignment_id,target_assignment_id,strength").eq("course_id", courseId).order("id"), "Segment Assignment dependencies")
  ]);
  const lessonOrder = new Map(lessons.map((lesson) => [text(lesson, "id"), Number(lesson.display_order)]));
  const orderedNodeIds = [...coverages]
    .sort((left, right) => (lessonOrder.get(text(left, "lesson_id")) ?? Number.MAX_SAFE_INTEGER) - (lessonOrder.get(text(right, "lesson_id")) ?? Number.MAX_SAFE_INTEGER)
      || Number(left.display_order) - Number(right.display_order)
      || text(left, "node_id").localeCompare(text(right, "node_id")))
    .map((row) => text(row, "node_id"))
    .filter((nodeId, index, values) => values.indexOf(nodeId) === index);
  const [knowledge,microByNode] = await Promise.all([
    fetchNavigationRowsByChunks(orderedNodeIds,ids=>client.from("user_knowledge_states")
      .select("node_id,status").eq("user_id",userId).in("node_id",ids).order("node_id"), "Segment learner Knowledge"),
    planCPreview() ? readSegmentMicro(client,userId,courseId,orderedNodeIds,edition?.revision) : new Map(micros.map((row) => [text(row, "knowledge_id"), {
    pathId: text(row, "id"),
    title: text(row, "title"),
    ...(Number(row.estimated_minutes) > 0 ? { estimatedMinutes: Number(row.estimated_minutes) } : {})
  }]))
  ]);
  const statusByNode = new Map(knowledge.map((row) => [text(row, "node_id"), text(row, "status") as LearnerEvidenceStatus]));
  const assignmentStatus = new Map(assignmentStates.map((row) => [text(row, "assignment_id"), text(row, "status") as AssignmentProgressStatus]));
  const facts=practiceFactsById(assignmentStates);
  const routeAssignments = projectRouteAssignments({
    orderedNodeIds,
    pendingMicroNodes:new Set([...microByNode].filter(([,m])=>"pendingRequired" in m && m.pendingRequired).map(([id])=>id)),
    accessiblePoints:assignments.some(row=>row.point_placement) ? await allowedPracticePoints(client,userId,courseId,{edition,states:assignmentStates}) : undefined,
    assignments: assignments.map((row) => ({
      pointPlacement:practicePlacement(row.point_placement),completionCriterion:practiceCriterion(row.completion_criterion,facts[String(row.id)]),
      assignmentId: text(row, "id"), title: text(row, "title"), order: Number(row.display_order),
      estimatedMinutes: row.estimated_minutes == null ? undefined : Number(row.estimated_minutes)
    })),
    coverages: assignmentCoverages.map((row) => ({ assignmentId: text(row, "assignment_id"), nodeId: text(row, "node_id"),required:row.required===true })),
    dependencies: dependencies.map((row) => ({ sourceAssignmentId: text(row, "source_assignment_id"), targetAssignmentId: text(row, "target_assignment_id"), strength: text(row, "strength") })),
    knowledgeStatuses: statusByNode,
    assignmentStatuses: assignmentStatus,
    published: true
  });
  const segment = buildFirstSegment({ orderedNodeIds, microByNode, practiceByNode: firstPracticeByNode(routeAssignments), knowledgeStatusByNode: statusByNode, assignmentStatusByAssignment: assignmentStatus });
  const firstChapter = chapters[0];
  const chapterLessonIds = new Set(lessons.filter((lesson) => text(lesson, "chapter_id") === (firstChapter ? text(firstChapter, "id") : "")).map((lesson) => text(lesson, "id")));
  const chapterOneNodeIds = orderedNodeIds.filter((nodeId) => coverages.some((coverage) => text(coverage, "node_id") === nodeId && chapterLessonIds.has(text(coverage, "lesson_id"))));
  return { segment, orderedNodeIds, chapterOneNodeIds, knowledgeStatusByNode: statusByNode };
}
