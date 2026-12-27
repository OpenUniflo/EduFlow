import { materialCourse } from "./materialSource.js";
import { createServerSupabase } from "./supabase.js";
import { routePointAccess } from "./practicePlacement.js";
import { planCPreview } from "./planCPreview.js";
import { readPersonalCourseRoute } from "./personalCourseRoute.js";
import { hasUnmetHardPrerequisite, satisfiesTeachingPrerequisite } from "../../src/shared/learning/teachingPrerequisites.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "./http.js";
import { dataOrThrow } from "./query.js";

type Row = Record<string, unknown>;

export async function requirePublishedCourse(client: SupabaseClient, courseId: string) {
  const result = await client.from("courses").select("id,lifecycle,revision,course_type").eq("id", courseId).maybeSingle();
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

type Activity = { activityVersion?: unknown } & (
  | { operation: "join" | "leave"; revision?: string }
  | { operation: "open"; materialId: string; nodeId: string; segmentId?: string; revision?: string }
  | { operation: "read"; materialId: string; segmentId: string; lessonId?: string; viewed?: string[]; revision?: string }
);

type ActivityResult = {
  userId: string;
  courseId: string;
  revision: string;
  activityVersion: string;
  activityMatched: boolean;
  isActive: boolean;
  changed: boolean;
  updatedAt: string;
  recentLessonId?: string;
  materialStates: Record<string, unknown>;
};

const changedReading = () => new ApiError(409, "reading_edition_changed", "课程或资料版本已变化，请重新打开课程后继续阅读。");

/** The session authorizes the course. The transaction checks its edition and
 * exact material location again, then returns the durable membership facts. */
export async function writeCourseMembership(client: SupabaseClient, userId: string, courseId: string, action: Activity) {
  const course = await materialCourse(client, userId, courseId);
  if (!course) throw new ApiError(404, "published_course_not_found", "课程未发布或已无法访问。");
  if ((action.operation === "open" && planCPreview() || action.revision !== undefined) &&
      action.revision !== course.revision) throw changedReading();
  const opening = action.operation === "open";
  const reading = action.operation === "read";
  const { data, error } = await createServerSupabase().rpc("record_course_activity", {
    p_actor: userId, p_course: courseId, p_operation: action.operation,
    p_activity_version: typeof action.activityVersion === "string" && action.activityVersion.length <= 36 ? action.activityVersion : null,
    p_revision: reading && action.revision === undefined ? null : course.revision,
    p_material: opening || reading ? action.materialId : null,
    p_node: opening ? action.nodeId : null, p_segment: reading || opening ? action.segmentId ?? null : null,
    p_lesson: reading ? action.lessonId ?? null : null, p_viewed: reading ? action.viewed ?? null : null,
  });
  if (error?.code === "PGRST202" && error.message.includes("public.record_course_activity("))
    throw new ApiError(409, "course_activity_pending", "课程服务正在升级，请稍后重试。");
  if (error?.code === "PT409" && error.message === "course_activity_changed")
    throw new ApiError(409, "course_activity_changed", "选课或阅读进度已变化，请刷新课程后重新确认。");
  if (error?.code === "PT409") throw changedReading();
  if (error?.code === "42501") throw new ApiError(404, "published_course_not_found", "课程未发布或已无法访问。");
  if (error?.code === "P0002") {
    if (action.operation === "leave") throw new ApiError(404, "course_membership_not_found", "未找到这门课的选课记录。");
    throw new ApiError(404, "material_learning_unavailable", "这份资料在当前课程中不可用，请重新选择。");
  }
  if (error?.code === "22023") throw new ApiError(422, "invalid_material_progress", "阅读位置与课程资料不匹配，请重新打开资料。");
  return dataOrThrow(data as ActivityResult, error, "Course activity");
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
  if (unmet) throw new ApiError(403, 'teaching_prerequisite_required', '请先满足学习前置条件，再开始这项小练习。');
  return { ...personal.route, activeVersionId: personal.activeVersionId };
}
