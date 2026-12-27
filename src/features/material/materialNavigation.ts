import type { CourseRuntimeData } from "../course/runtime/courseRuntime";
import type { MaterialKnowledgeCoverageRole } from "@/features/course/types";
import { selectPrimaryCurriculumCoverage } from "../course/curriculum/curriculumOrdering";
import { compareMaterialKnowledgeCoverages, MATERIAL_COVERAGE_ROLE_PRIORITY } from "./materialCoverageOrdering";
import { getMaterialSegmentOrder } from "./materialOrdering";

export type KnowledgeMaterialEntry = {
  materialId: string;
  materialTitle: string;
  lessonId: string;
  segmentId: string;
  segmentTitle?: string;
  segmentOrder: number;
  role: MaterialKnowledgeCoverageRole;
};

export function buildMaterialDeepLink(input: { courseId: string; materialId: string; segmentId?: string; edition?: string }) {
  const query = new URLSearchParams();
  if (input.segmentId) query.set("segment", input.segmentId);
  if (input.edition) query.set("edition", input.edition);
  return `/courses/${input.courseId}/materials/${input.materialId}${query.size ? "?" + query : ""}`;
}

export function resolveInitialMaterialSegment(input: { segmentIds: string[]; requestedSegmentId?: string | null; recentSegmentId?: string }) {
  const valid = new Set(input.segmentIds);
  if (input.requestedSegmentId && valid.has(input.requestedSegmentId)) return input.requestedSegmentId;
  if (input.recentSegmentId && valid.has(input.recentSegmentId)) return input.recentSegmentId;
  return input.segmentIds[0] ?? "";
}

export function resolveKnowledgeMaterialEntry(runtime: CourseRuntimeData, nodeId: string, materialId: string): KnowledgeMaterialEntry | null {
  const material = runtime.materials.find((item) => item.id === materialId);
  if (!material) return null;
  const segmentById = new Map(material.segments.map((segment) => [segment.id, segment]));
  const segmentOrderById = new Map(material.segments.map((segment) => [segment.id, getMaterialSegmentOrder(material, segment)]));
  const coverage = runtime.materialKnowledgeCoverages
    .filter((item) => item.nodeId === nodeId && item.materialId === materialId && segmentById.has(item.segmentId))
    .sort((left, right) => compareMaterialKnowledgeCoverages(left, right, segmentOrderById))[0];
  const segment = coverage ? segmentById.get(coverage.segmentId) : undefined;
  const lessonId = selectPrimaryCurriculumCoverage(
    runtime.curriculumCoverages.filter((item) => item.nodeId === nodeId),
    runtime.lessons
  )?.lessonId;
  return coverage && segment && lessonId ? {
    materialId,
    materialTitle: material.title,
    lessonId,
    segmentId: segment.id,
    segmentTitle: segment.title,
    segmentOrder: getMaterialSegmentOrder(material, segment),
    role: coverage.role
  } : null;
}

export function resolveKnowledgeMaterialEntries(runtime: CourseRuntimeData, nodeId: string) {
  const materialById = new Map(runtime.materials.map((material) => [material.id, material]));
  const materialIds = Array.from(new Set(runtime.materialKnowledgeCoverages.filter((coverage) => coverage.nodeId === nodeId).map((coverage) => coverage.materialId)));
  return materialIds.flatMap((materialId) => {
    const entry = resolveKnowledgeMaterialEntry(runtime, nodeId, materialId);
    return entry ? [entry] : [];
  }).sort((left, right) => MATERIAL_COVERAGE_ROLE_PRIORITY[left.role] - MATERIAL_COVERAGE_ROLE_PRIORITY[right.role]
    || (materialById.get(left.materialId)?.order ?? Number.MAX_SAFE_INTEGER) - (materialById.get(right.materialId)?.order ?? Number.MAX_SAFE_INTEGER)
    || left.segmentOrder - right.segmentOrder
    || left.materialId.localeCompare(right.materialId));
}
