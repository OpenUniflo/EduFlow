import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { practiceConflict } from "../../src/shared/learning/practiceLifecycle.js";
import { ApiError } from "./http.js";
import { dataOrThrow } from "./query.js";
import { planCPreview } from "./planCPreview.js";

type Command = "start_practice" | "record_browser_assignment_review"
  | "record_conversation_assignment_attempt" | "record_conversation_action_assignment_attempt";

export function requirePracticeAccount(actor: string, expected?: unknown) {
  if (expected !== undefined && expected !== actor)
    throw new ApiError(409, "practice_account_changed", "登录账号已变化，请重新打开课程。");
}

// The displayed edition can only restrict an already authorised operation.
// During rollout, old links without an edition may still read saved receipts.
export function checkDisplayedPractice(displayed: unknown, authorized: unknown) {
  if (displayed === undefined && !planCPreview()) return;
  if (requirePracticeRevision(displayed) !== authorized)
    throw new ApiError(409, "practice_terms_changed", "课程版本或任务已变化，请重新打开课程。");
}

export function practiceGateConflict(error: PostgrestError | null, command?: Command) {
  if (!error) return;
  // During a rolling deployment an older database has no revision-aware
  // command. Never retry that request with the previous, unbound signature.
  if (command && error.code === "PGRST202" &&
      error.message.includes(`public.${command}(`) && /\bp_revision\b/.test(error.message))
    throw new ApiError(409, "practice_upgrade_pending", "实践服务正在升级，请稍后重试。");
  if (command && ["42501", "P0002"].includes(error.code))
    throw new ApiError(404, "assignment_not_found", "无法访问这项实践任务。");
  if (error.message === "Assignment dependency required")
    throw new ApiError(403, "assignment_prerequisite_required", "请先完成并通过前置实践任务。");
  if (error.message === "practice_terms_changed")
    throw new ApiError(409, "practice_terms_changed", "课程版本或任务已变化，请重新打开课程。");
  if (error.message === "attempt_withdrawn")
    throw new ApiError(409, "attempt_withdrawn", practiceConflict.withdrawn);
}

export function requirePracticeRevision(revision: unknown) {
  if (typeof revision !== "string" || !revision.trim())
    throw new ApiError(409, "practice_terms_changed", "无法核对课程版本，请重新打开课程。");
  return revision;
}

type PracticeScope = {
  actor: string;
  course: string;
  task: string;
  revision: unknown;
  repeat?: string;
  execution?: { id: string; routeVersionId?: string };
};

/** Both the task page and the route panel start the same bound practice.
 * Only the transaction may activate the course or raise learning state. */
export async function startPractice(server: SupabaseClient, scope: PracticeScope) {
  const { actor, course, task, revision, repeat, execution } = scope;
  if (execution && (!execution.routeVersionId || repeat))
    throw new ApiError(409, "action_transition_rejected", "无法核对本次行动，请重新选择。");
  const { data, error } = await server.rpc("start_practice", {
    p_actor: actor, p_course: course, p_task: task, p_repeat: repeat ?? null,
    p_revision: requirePracticeRevision(revision), p_run: execution?.id ?? null, p_route: execution?.routeVersionId ?? null,
  });
  practiceGateConflict(error, "start_practice");
  if (error?.message === "assignment_review_already_submitted")
    throw new ApiError(409, "assignment_state_conflict", practiceConflict.submitted);
  if (error?.message === "repeat_attempt_conflict")
    throw new ApiError(409, "repeat_attempt_conflict", "最新提交已变化，请重新查看任务。");
  if (execution && error && ["23514", "PT409", "40001"].includes(error.code))
    throw new ApiError(409, "action_transition_rejected", "执行状态、资源或结果资料已变化，请刷新后检查。");
  return dataOrThrow(data, error, "Start practice");
}
