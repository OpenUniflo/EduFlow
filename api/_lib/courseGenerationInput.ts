import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "./http.js";
import { checkPracticeActionConflict } from "./practiceActionConflict.js";

export function checkCourseGenerationError(error: { code?: string; message?: string; details?: string } | null) {
  if (!error) return;
  if (error.code === "42501") throw new ApiError(403, "course_mapping_forbidden", "课程归属或生成权限已变化，请重新核对。");
  if (error.code === "23514" && error.message === "course_generation_draft_exists")
    throw new ApiError(409, error.message, "已有保存的课程草稿，请打开草稿继续编辑。");
  if (error.code === "23514" && error.message === "course_generation_curriculum_in_use")
    throw new ApiError(409, error.message, "课程已有实践任务或章节成果。重新生成大纲会影响这些内容，请在课程草稿中调整。");
  if (error.code === "22023" && error.message === "course_target_outcome_required")
    throw new ApiError(422, "course_target_outcome_required", "请先填写课程目标，再生成实践任务。");
  if (error.code === "40001" && error.message === "course_generation_input_changed")
    throw new ApiError(409, "course_generation_input_changed", "课程或生成依据已变化，请刷新并重新生成。");
  checkPracticeActionConflict(error);
  throw new Error(`Course generation failed: ${error.code}`);
}

// The persistence commands use the same check after locking the run and
// before any course changes. Preparation never writes learner-facing data.
export async function checkCourseGenerationInput(server: SupabaseClient, phase: "mapping" | "knowledge", runId: string) {
  const { error } = await server.rpc("check_course_generation_input", { p_phase: phase, p_run_id: runId });
  checkCourseGenerationError(error);
}
