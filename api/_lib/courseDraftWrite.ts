import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "./http.js";
import { dataOrThrow } from "./query.js";

function conflict() {
  return new ApiError(409, "authoring_draft_conflict", "草稿已变化，请重新打开后再保存。");
}

/** Persist a validated overlay. Both course creation from a copy and the editor
 * use revision zero exclusively for creation. Never retry a conflict as an upsert. */
export async function writeCourseDraft(db: SupabaseClient, courseId: string, actor: string,
  payload: {state: unknown; previewRuntime: unknown}, expectedRevision: number) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new ApiError(400, "invalid_authoring_revision", "expectedRevision is required");
  }
  const changes = {author_user_id:actor, payload, revision:expectedRevision + 1};
  const result = expectedRevision === 0
    ? await db.from("course_authoring_drafts").insert({
        ...changes, course_id:courseId, schema_version:2,
      }).select("revision,updated_at").maybeSingle()
    : await db.from("course_authoring_drafts").update({
        ...changes, updated_at:new Date().toISOString(),
      }).eq("course_id",courseId).eq("revision",expectedRevision).select("revision,updated_at").maybeSingle();
  if (result.error?.code === "23505" || result.error?.code === "40001") throw conflict();
  const row = dataOrThrow(result.data, result.error, "Authoring draft write");
  if (!row) throw conflict();
  return {revision:Number(row.revision), updatedAt:String(row.updated_at)};
}
