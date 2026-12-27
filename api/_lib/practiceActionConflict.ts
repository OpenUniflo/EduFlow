import { ApiError } from "./http.js";

// Only the exact business rejections from the projection guards belong here.
// Template administrators may edit an action without access to a bound course.
export function checkPracticeActionConflict(error: { code?: string; message?: string; details?: string } | null, includeLocation = true) {
  if (error?.code !== "23514") return;
  const code = error.message;
  if (code === "practice_action_scope_conflict")
    throw new ApiError(409, code, "同一实践任务只能用于同一个学习点或同一条学习关系上的行动，请检查任务关联。");
  if (code === "practice_mapping_published")
    throw new ApiError(409, code, "课程已有发放版本或学习记录，请在课程草稿中调整任务并重新发布。");
  if (code !== "practice_action_in_use" && code !== "practice_action_target_missing" && code !== "practice_action_input_required") return;
  let location = "";
  if (includeLocation && error.details) {
    try {
      const { task, point, action } = JSON.parse(error.details);
      location = [point, task, action].filter(value => typeof value === "string" && value.trim())
        .map(value => "「" + value + "」").join(" → ");
    } catch { /* No location is available for a direct configuration change. */ }
  }
  const reason = {
    practice_action_input_required: "这项行动无法使用必需的上游成果。请调整行动关联的任务，或核对后将输入改为可选。",
    practice_action_in_use: "已有学员选定或正在执行这项行动。请保留原任务和对应学习点，等行动结束后再调整。",
    practice_action_target_missing: "行动需要关联的答题或代码任务。请恢复任务及对应学习点的评价关联，或先调整行动绑定。",
  }[code];
  throw new ApiError(409, code, location ? location + "。" + reason : reason);
}
