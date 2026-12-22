import { sortAssignments } from "@/features/material/materialOrdering";
import { sortCurriculumCoverages } from "../curriculum/curriculumOrdering";
import type { CourseRuntimeData } from "../runtime/courseRuntime";
import { classroomCourseRuntime } from "../classroom/courseCatalog";
import type { ClassCourseMap } from "../classroom/courseMap";

type Source =
  | { kind: "platform"; runtime: CourseRuntimeData }
  | { kind: "class"; classId: string; courseId: string; revision: number; map: ClassCourseMap; releasedTaskIds: readonly string[] };

/** Only populated from audited source revisions, never from a title or current node. */
export type SourceProof = {
  positionKey: string;
  nodeId: string;
  revisionId: string;
  originalDigest: string;
  // Digest over the retained original steps and rules only. Exclude proven additions.
  retainedDigest: string;
};

function decision(proofs: readonly SourceProof[], nodeId: string) {
  const proof = proofs[0];
  if (proofs.length !== 1 || proof.nodeId !== nodeId || !proof.revisionId.trim() ||
    ![proof.originalDigest, proof.retainedDigest].every(value => /^[a-f0-9]{64}$/.test(value))) {
    return { action: "review" as const, reason: "unverified-source" };
  }
  return {
    action: proof.originalDigest === proof.retainedDigest ? "reference" as const : "copy" as const,
    sourceRevision: proof.revisionId,
  };
}

/** Dry run only. The result cannot confer visibility, record completion or allocate graph nodes. */
export function planPointMigration(source: Source, proofs: readonly SourceProof[] = []) {
  const runtime = source.kind === "platform" ? source.runtime
    : classroomCourseRuntime(source.map, source.classId, source.courseId, source.revision);
  const courseId = runtime.course.id;
  const scope = source.kind === "platform" ? ["platform", courseId, runtime.revision]
    : ["class", source.classId, courseId, source.revision];
  const lessons = new Map(runtime.lessons.filter(l => l.courseId === courseId).map(l => [l.id, l]));
  const chapters = new Set(runtime.chapters.filter(ch => ch.courseId === courseId).map(ch => ch.id));
  const evidence = new Map<string, SourceProof[]>();
  for (const proof of proofs) {
    const list = evidence.get(proof.positionKey) ?? [];
    list.push(proof);
    evidence.set(proof.positionKey, list);
  }
  const seen = new Set<string>();
  const conflicts: string[] = [];
  function identity(kind: string, id: string) {
    const key = JSON.stringify([...scope, kind, id]);
    if (seen.has(key)) conflicts.push(key);
    seen.add(key);
    return key;
  }
  // The legacy reader collapses repeated nodes within a chapter. Flag the
  // source before using its projection so this cannot silently lose a position.
  if (source.kind === "class") {
    for (const chapter of source.map.chapters) {
      const ids = new Set<string>();
      for (const node of chapter.nodes) {
        if (ids.has(node.id)) conflicts.push(JSON.stringify([...scope, "duplicate", chapter.id, node.id]));
        ids.add(node.id);
      }
    }
  }
  const byNode = new Map<string, string[]>();
  const positions = sortCurriculumCoverages(runtime.curriculumCoverages, runtime.lessons).map(row => {
    const key = identity("coverage", row.id);
    const chapterId = lessons.get(row.lessonId)?.chapterId;
    const position = { key, chapterId, lessonId: row.lessonId, nodeId: row.nodeId };
    if (row.courseId !== courseId || !chapterId || !chapters.has(chapterId)) {
      return { ...position, action: "review" as const, reason: "invalid-position" };
    }
    const links = byNode.get(row.nodeId) ?? [];
    links.push(key);
    byNode.set(row.nodeId, links);
    return { ...position, ...decision(evidence.get(key) ?? [], row.nodeId) };
  });

  const released = source.kind === "class" ? new Set(source.releasedTaskIds) : undefined;
  const assignments = sortAssignments(runtime.assignments).map(task => {
    const key = identity("assignment", task.id);
    const links = runtime.assignmentCoverages.filter(row => row.assignmentId === task.id);
    const candidates = links.flatMap(row => byNode.get(row.nodeId) ?? []);
    const reason = released && !released.has(task.id) ? "not-issued"
      : task.courseId !== courseId || links.some(row => !byNode.has(row.nodeId))
      ? "invalid-coverage" : !links.length ? "unplaced" : candidates.length > 1 ? "ambiguous" : null;
    return { key, taskId: task.id, candidates, reason };
  });
  const tasks = new Set(assignments.map(row => row.taskId));
  const missingFromMap = [...(released ?? [])].filter(id => !tasks.has(id));
  const orphanLinks = runtime.assignmentCoverages.filter(row => !tasks.has(row.assignmentId)).map(row => row.id);
  const unusedProofs = [...evidence.keys()].filter(key => !positions.some(row => row.key === key));
  const unresolved = positions.filter(row => row.action === "review").length +
    assignments.filter(row => row.reason).length + conflicts.length + missingFromMap.length + orphanLinks.length + unusedProofs.length;
  return { scope, positions, assignments, conflicts, missingFromMap, orphanLinks, unusedProofs, unresolved };
}
