import { ApiError } from "./http.js";

/** The release flag is bound to one project, not a Boolean that might be copied to another deployment. */
export function planCPreview(env: NodeJS.ProcessEnv = process.env): boolean {
  const target = env.EDUFLOW_PLAN_C_PREVIEW;
  if (!target) return false;
  const local = target === "local" && !env.VERCEL && !env.VERCEL_ENV;
  const hosted = /^[a-z]{20}$/.test(target) && env.VERCEL_ENV === "preview"
    && env.VERCEL_GIT_COMMIT_REF === "prototype";
  const expected = local ? "http://127.0.0.1:54321" : "https://" + target + ".supabase.co";
  if (!(local || hosted) || env.SUPABASE_URL !== expected || env.VITE_SUPABASE_URL !== expected) {
    throw new ApiError(503, "preview_target_mismatch", "预览环境与数据库配置不匹配。");
  }
  return true;
}
