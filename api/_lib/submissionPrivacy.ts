import { assertSubmissionSafe } from "../../src/shared/learning/submissionPrivacy.js";
import { ApiError } from "./http.js";

export function requireSafeSubmission(value: unknown) {
  try { assertSubmissionSafe(value); }
  catch { throw new ApiError(422, "private_submission", "提交内容过大或包含附件、文件地址或凭据。"); }
}
