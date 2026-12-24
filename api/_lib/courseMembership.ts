import { routePointAccess } from "./practicePlacement.js";
import { planCPreview } from "./planCPreview.js";
import { readPersonalCourseRoute } from "./personalCourseRoute.js";
import { hasUnmetHardPrerequisite, satisfiesTeachingPrerequisite } from "../../src/shared/learning/teachingPrerequisites.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "./http.js";
import { dataOrThrow } from "./query.js";

type Row = Record<string, unknown>;

export async function requirePublishedCourse(client: SupabaseClient, courseId: string) {
  const result = await client.from("courses").select("id,lifecycle,revision").eq("id", courseId).maybeSingle();
  const course = dataOrThrow(result.data as Row | null, result.error, "Published Course lookup");
  if (!course || course.lifecycle !== "published") throw new ApiError(404, "published_course_not_found", "Published Course is unavailable");
  return course;
}

export async function requireCourseKnowledge(client: SupabaseClient, courseId: string, nodeId: string) {
  await requirePublishedCourse(client, courseId);
  const result = await client.from("curriculum_coverages").select("id").eq("course_id", courseId).eq("node_id", nodeId).limit(1).maybeSingle();
  const coverage = dataOrThrow(result.data as Row | null, result.error, "Course Knowledge coverage lookup");
  if (!coverage) throw new ApiError(400, "knowledge_not_in_course", "Knowledge is not covered by this Course");
}

type MembershipAction = "activate" | "deactivate" | { action: "material"; recentLessonId?: string; updatedAt?: string };

// Goal selection reports whether it joined or resumed. Re-selecting an
// active course must not refresh the activity timestamp.
export function writeCourseMembership(client: SupabaseClient, userId: string, courseId: string, action: "select"): Promise<boolean>;
export function writeCourseMembership(client: SupabaseClient, userId: string, courseId: string, action: MembershipAction): Promise<string>;
export async function writeCourseMembership(client: SupabaseClient, userId: string, courseId: string, action: MembershipAction | "select") {
  await requirePublishedCourse(client, courseId);
  const updatedAt = (typeof action === "object" ? action.updatedAt : undefined) ?? new Date().toISOString();
  const membership = { user_id: userId, course_id: courseId };
  const activation = { is_active: true, updated_at: updatedAt };
  const states = client.from("user_course_states");
  if (action === "deactivate") {
    const result = await states.update({ is_active: false, updated_at: updatedAt }).eq("user_id", userId).eq("course_id", courseId);
    dataOrThrow(result.data, result.error, "Course membership deactivation");
  } else if (action === "select") {
    const inserted = await states.upsert({ ...membership, ...activation }, {
      onConflict: "user_id,course_id", ignoreDuplicates: true
    }).select("course_id");
    if (dataOrThrow(inserted.data, inserted.error, "Join existing course")?.length) return true;
    const resumed = await client.from("user_course_states").update(activation)
      .match(membership).eq("is_active", false).select("course_id");
    return Boolean(dataOrThrow(resumed.data, resumed.error, "Reactivate existing course")?.length);
  } else {
    const lesson = typeof action === "object" ? { recent_lesson_id: action.recentLessonId ?? null } : {};
    const result = await states.upsert({ ...membership, ...activation, ...lesson });
    dataOrThrow(result.data, result.error, "Course membership activation");
  }
  return updatedAt;
}

export function activateCourse(client: SupabaseClient, userId: string, courseId: string) {
  return writeCourseMembership(client, userId, courseId, "activate");
}

/** Course-context learning is authorized only by the current selected route. */
export async function requirePersonalCourseRouteKnowledge(client: SupabaseClient, userId: string, courseId: string, nodeId: string) {
  await requirePublishedCourse(client, courseId);
  const personal = await readPersonalCourseRoute(client, userId, courseId);
  if (!personal.route.selectedNodeIds.includes(nodeId)) throw new ApiError(400, "knowledge_not_in_course", "Knowledge is not in the active personal route");
  return personal;
}

/** Only hard prerequisites gate learning; acquired nodes remain reviewable. */
export async function requireMicroTeachingEligibility(client: SupabaseClient, userId: string, courseId: string, nodeId: string) {
  const personal = await requirePersonalCourseRouteKnowledge(client, userId, courseId, nodeId);
  const acquired = new Set(personal.states.filter(row => satisfiesTeachingPrerequisite(String(row.status))).map(row => String(row.node_id)));
  const unmet = planCPreview()
    ? (await routePointAccess(client,userId,courseId,personal.route,personal.states)).blocked.has(nodeId)
    : hasUnmetHardPrerequisite(nodeId, acquired, personal.route.prerequisiteEdges);
  if (unmet) throw new ApiError(403, 'teaching_prerequisite_required', 'Complete the hard prerequisites before starting this Micro');
  return { ...personal.route, activeVersionId: personal.activeVersionId };
}
