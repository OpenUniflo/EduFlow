import { sortAssignments } from "@/features/material/materialOrdering";
import { sortCurriculumCoverages } from "../curriculum/curriculumOrdering";
import type { CourseRuntimeData } from "../runtime/courseRuntime";
import { classroomCourseRuntime } from "../classroom/courseCatalog";
import type { ClassCourseMap } from "../classroom/courseMap";

type Source =
  | { kind: "platform"; runtime: CourseRuntimeData }
  | { kind: "class"; classId: string; courseId: string; revision: number; map: ClassCourseMap; releasedTaskIds: readonly string[] };

/** Proofs come from audited exports joined to the revision and copy lineage
 * tables. A changed digest alone is a recommendation, never proof of a copy. */
type RevisionProof = {
  nodeId: string;
  revisionId: string;
  base: Record<string, unknown>;
};

export type SourceProof = {
  positionKey: string;
  nodeId: string;
  revisionId: string | null;
  original: unknown;
  retained: unknown;
  source?: RevisionProof | null;
  copyRevisionId?: string | null;
  copy?: (RevisionProof & { sourceRevisionId: string | null }) | null;
};

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// PostgreSQL jsonb ignores object key order, but activity and rule order matters.
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => sameJson(item, b[i]));
  }
  return object(a) && object(b) && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(k => Object.prototype.hasOwnProperty.call(b, k) && sameJson(a[k], b[k]));
}

function matchesRevision(base: unknown, revision: RevisionProof) {
  if (!object(base)) return false;
  const { activities, requirements, ...metadata } = base;
  return Array.isArray(activities) && Array.isArray(requirements) &&
    ["title", "description", "type", "criteria"].every(key => Object.prototype.hasOwnProperty.call(metadata, key)) &&
    sameJson(metadata, revision.base);
}

export function decidePointMapping(proofs: readonly SourceProof[], nodeId: string) {
  const proof = proofs[0];
  if (proofs.length !== 1 || proof.nodeId !== nodeId || !proof.revisionId?.trim() ||
      proof.source?.nodeId !== nodeId || proof.source.revisionId !== proof.revisionId ||
      !matchesRevision(proof.original, proof.source) || !object(proof.retained)) {
    return { action: "review" as const, reason: "unverified-source", targetRevisionId: null };
  }
  const sourceRevision = proof.revisionId;
  if (sameJson(proof.original, proof.retained)) {
    return { action: "reference" as const, sourceRevision, targetRevisionId: sourceRevision };
  }
  const copy = proof.copy;
  if (!copy?.nodeId.trim() || copy.nodeId === nodeId || !copy.revisionId.trim() ||
      copy.revisionId === sourceRevision || copy.revisionId !== proof.copyRevisionId ||
      copy.sourceRevisionId !== sourceRevision || !matchesRevision(proof.retained, copy)) {
    return { action: "review" as const, reason: "unverified-copy", recommendation: "copy" as const,
      sourceRevision, targetRevisionId: null };
  }
  return { action: "copy" as const, sourceRevision, targetRevisionId: copy.revisionId };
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
      return { ...position, action: "review" as const, reason: "invalid-position", targetRevisionId: null };
    }
    const links = byNode.get(row.nodeId) ?? [];
    links.push(key);
    byNode.set(row.nodeId, links);
    return { ...position, ...decidePointMapping(evidence.get(key) ?? [], row.nodeId) };
  });

  const released = source.kind === "class" ? new Set(source.releasedTaskIds) : undefined;
  const assignments = sortAssignments(runtime.assignments).map(task => {
    const key = identity("assignment", task.id);
    const links = runtime.assignmentCoverages.filter(row => row.assignmentId === task.id);
    const placement = task.pointPlacement;
    const candidates = placement ? byNode.get(placement.nodeId) ?? []
      : links.flatMap(row => byNode.get(row.nodeId) ?? []);
    const reason = released && !released.has(task.id) ? "not-issued"
      : task.courseId !== courseId || (placement && (links.length || !candidates.length)) || links.some(row => !byNode.has(row.nodeId))
      ? "invalid-coverage" : !links.length && !placement ? "unplaced" : candidates.length > 1 ? "ambiguous" : null;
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

/** Compare one already-scoped source export with its persisted ledger. Missing
 * source rows are reported, never interpreted as instructions to delete. */
export type LedgerIdentity = {
  sourceEnvironment: string;
  positionKey: string;
  sourceDigest: string;
  ruleVersion: string;
  decision: "review" | "reference" | "copy";
  targetRevisionId: string | null;
};

export function reconcilePointMappings(
  sourceEnvironment: string,
  plan: ReturnType<typeof planPointMigration>,
  sourceDigests: ReadonlyMap<string, string>,
  ledger: readonly LedgerIdentity[],
) {
  if (!sourceEnvironment.trim()) throw new Error("Missing migration source");
  const existing = new Map<string, LedgerIdentity>();
  const conflicts = new Set(plan.conflicts);
  const prefix = JSON.stringify(plan.scope).slice(0, -1) + ',"coverage",';
  for (const row of ledger) {
    if (row.sourceEnvironment !== sourceEnvironment || !row.positionKey.startsWith(prefix)) continue;
    if (existing.has(row.positionKey)) conflicts.add(row.positionKey);
    existing.set(row.positionKey, row);
  }
  const insert: string[] = [], skip: string[] = [], review: string[] = [];
  const missing = new Set(existing.keys());
  for (const position of plan.positions) {
    const key = position.key;
    missing.delete(key);
    if (conflicts.has(key)) continue;
    const digest = sourceDigests.get(key);
    const previous = existing.get(key);
    if (!digest || !/^[0-9a-f]{64}$/.test(digest)) {
      review.push(key);
    } else if (previous && (previous.ruleVersion !== "1.6" || previous.sourceDigest !== digest ||
      previous.decision !== position.action ||
      previous.targetRevisionId !== position.targetRevisionId)) {
      conflicts.add(key);
    } else if (position.action === "review") {
      review.push(key);
    } else if (previous) {
      skip.push(key);
    } else {
      insert.push(key);
    }
  }
  return { insert, skip, review, conflicts: [...conflicts], missing: [...missing],
    ready: !plan.unresolved && !conflicts.size && !missing.size && !review.length };
}
