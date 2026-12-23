import {classMicroPublication} from "./classMicroPublication.js";
import { isDeepStrictEqual } from "node:util";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClassCourseMap } from "../../src/features/course/classroom/courseMap.js";
import type { CourseAuthoringDraftState } from "../../src/features/course/authoring/courseAuthoringDraft.js";
import { ApiError } from "./http.js";
import { allRows } from "./query.js";

type Course = {
  id: string;
  lifecycle: string;
  class_scoped: boolean;
  course_type: string;
};

type Row = Record<string, unknown>;
const text = (row: Row, key: string) => String(row[key]);
const optionalText = (row: Row, key: string) =>
  row[key] == null ? undefined : String(row[key]);

const sorted = (rows: unknown) =>
  (rows as Row[])
    .slice()
    .sort((a, b) => Number(a.position) - Number(b.position));
export async function readCourseMicroPaths(
  server: SupabaseClient,
  courseId: string,
) {
  const paths = await allRows(
    server
      .from("micro_learning_paths")
      .select("*,micro_units(*,micro_steps(*))")
      .eq("course_id", courseId).eq("class_edition",false)
      .order("id"),
    "Read course Micro",
  );
  return projectPaths(paths);
}

// The caller has already verified teacher access to the active global point.
// Never expose course supplements, private editions or learner progress here.
export async function readGlobalCopyPaths(server: SupabaseClient, node: string) {
  const paths = await allRows(server.from("micro_learning_paths")
    .select("*,micro_units(*,micro_steps(*))")
    .eq("knowledge_id",node).eq("scope","global").is("course_id",null)
    .eq("class_edition",false).eq("mode","learn").eq("status","published")
    .order("id"), "Read published point activities");
  return projectPaths(paths);
}

function projectPaths(paths: Row[]) {
  return paths.map((path) => ({
    revision: Number(path.revision),
    id: text(path, "id"),
    knowledgeId: text(path, "knowledge_id"),
    courseId: optionalText(path, "course_id"),
    scope: text(path, "scope"),
    title: text(path, "title"),
    description: optionalText(path, "description"),
    mode: text(path, "mode"),
    estimatedMinutes: Number(path.estimated_minutes),
    required: Boolean(path.required),
    status: text(path, "status"),
    units: sorted(path.micro_units).map((unit) => ({
      id: text(unit, "id"),
      pathId: text(unit, "path_id"),
      title: text(unit, "title"),
      description: optionalText(unit, "description"),
      position: Number(unit.position),
      estimatedMinutes: Number(unit.estimated_minutes),
      required: Boolean(unit.required),
      steps: sorted(unit.micro_steps).map((step) => ({
        id: text(step, "id"),
        kind: text(step, "kind"),
        title: text(step, "title"),
        body: text(step, "content"),
        interaction: step.interaction ?? undefined,
        successFeedback: optionalText(step, "success_feedback"),
        retryFeedback: optionalText(step, "retry_feedback"),
        transition: step.transition ?? undefined,
      })),
    })),
  }));
}

// Only the published server paths are executable by platform learners. Never
// issue draft interactions, or silently substitute the last published body.
export async function issuedPlatformMicro(
  db: SupabaseClient,
  course: Course,
  map: ClassCourseMap,
  state: CourseAuthoringDraftState,
) {
  const points = new Set(
    map.chapters.flatMap((ch) => ch.nodes.map((n) => n.id)),
  );
  const changed = state.microPathsEdited === true;
  const active =
    state.microPaths?.filter(
      (p) =>
        points.has(p.knowledgeId) &&
        p.mode === "learn" &&
        p.status !== "archived",
    ) ?? [];
  const conflict = () =>
    new ApiError(
      409,
      "micro_publication_required",
      "本次发放范围内有尚未同步的课程微学习，请先在平台课程中核对并发布微学习，再重新预览发班。",
    );
  if (course.class_scoped && changed && course.course_type==="standard") {
    if (state.microPaths?.some(path=>points.has(path.knowledgeId) && path.mode!=="learn" && path.status!=="archived")) throw conflict();
    return classMicroPublication(course.id,active);
  }
  if (
    course.class_scoped ||
    course.course_type !== "standard" ||
    !points.size
  ) {
    if (changed && active.length) throw conflict();
    return [];
  }
  // Issued copies use the locked class publication writer. They must never be
  // resolved as ordinary platform paths, even when their course is public.
  const copies = new Set((state.addedKnowledgeCandidates ?? []).filter(n=>n.copiedFrom).map(n=>n.id));
  const privateIds = new Set(map.chapters.flatMap(ch=>ch.nodes.filter(n=>!n.revisionId && copies.has(n.id)).map(n=>n.id)));
  const privatePaths = active.filter(p=>privateIds.has(p.knowledgeId));
  if ((!changed && privatePaths.length) || privatePaths.some(p=>p.status!=="draft" || p.revision!==undefined) ||
      state.microPaths?.some(p=>privateIds.has(p.knowledgeId) && p.mode!=="learn" && p.status!=="archived")) throw conflict();
  const issued = classMicroPublication(course.id,privatePaths);
  const edited = active.filter(p=>!privateIds.has(p.knowledgeId));
  const paths = (await readCourseMicroPaths(db, course.id)).filter(
    (path) =>
      points.has(path.knowledgeId) &&
      path.status === "published" &&
      path.mode === "learn" &&
      path.scope === "course",
  );
  if (paths.length && course.lifecycle !== "published") throw conflict();
  if (paths.length) {
    const positions = await allRows(
      db
        .from("curriculum_coverages")
        .select("id,node_id")
        .eq("course_id", course.id)
        .order("id"),
      "Check published course Micro locations",
    );
    const placed = new Set(positions.map((row) => row.node_id));
    if (paths.some((path) => !placed.has(path.knowledgeId))) {
      throw new ApiError(
        409,
        "micro_location_required",
        "微学习在已发布课程中缺少学习点位置，请先核对平台课程编排后再发班。",
      );
    }
  }
  if (changed) {
    // Ignore edits outside the opened chapters, and compare serialized content,
    // including steps and conditions, even for drafts predating revision fields.
    const drafts = new Map(edited.map((path) => [path.id, path]));
    if (
      edited.length !== paths.length ||
      paths.some((path) => {
        const draft = drafts.get(path.id);
        return (
          !draft ||
          !isDeepStrictEqual(JSON.parse(JSON.stringify(path)), {
            ...draft,
            revision: draft.revision ?? path.revision,
          })
        );
      })
    )
      throw conflict();
  }
  const shared = new Set(
    map.chapters.flatMap((ch) =>
      ch.nodes.filter((n) => n.revisionId).map((n) => n.id),
    ),
  );
  return [...issued, ...paths.map((p) => {
    const units = p.units.filter((u) => u.required);
    if (
      !shared.has(p.knowledgeId) ||
      !units.length ||
      units.some((u) => !u.steps.length)
    )
      throw conflict();
    return { id: p.id, pointId: p.knowledgeId, revision: p.revision };
  })];
}
