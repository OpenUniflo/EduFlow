import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { CourseCreationBrief } from "../../src/features/assistant/assistantContract.js";
import { ApiError } from "./http.js";
import { dataOrThrow } from "./query.js";

const identifier = z.string().trim().min(1).max(200);
const ids = z.array(identifier).max(1000);
const browserDraft = z.object({
  browserBriefId: z.string().uuid(),
  requirements: z.object({
    goal: z.string().trim().min(1).max(1000),
    learnerFoundation: z.string().trim().min(1).max(500),
    timeConstraint: z.string().trim().min(1).max(300),
    preferences: z.array(z.string().trim().min(1).max(160)).max(8),
    referenceCourseId: identifier.optional(),
  }),
  scope: z.object({ targetKnowledgeIds: ids.min(1), prerequisiteKnowledgeIds: ids, optionalKnowledgeIds: ids }),
  curriculum: z.object({ chapters: z.array(z.object({ title: z.string().trim().min(1).max(200), knowledgeIds: ids.min(1) })).min(1).max(20) }),
  creatorMetadata: z.object({
    desiredMaterialKnowledgeIds: ids, desiredMicroKnowledgeIds: ids, desiredAssignmentKnowledgeIds: ids,
  }),
});

export function parseBrowserCourseDraft(input: unknown, actor: string) {
  // The caller can only restrict a request to the account that confirmed it.
  // Ownership and every subsequent write still use the authenticated actor.
  if (!input || typeof input !== "object" || !("expectedUserId" in input) || input.expectedUserId !== actor)
    throw new ApiError(409, "brief_account_changed", "请使用原账号重新打开本机简报，核对后再创建草稿。");
  const parsed = browserDraft.safeParse(input);
  if (!parsed.success) throw new ApiError(422, "invalid_browser_course_draft", "请检查课程目标、知识范围和章节后再保存草稿。");
  return parsed.data;
}

function associatedId(userId: string, browserId: string, kind: string) {
  const hex = createHash("sha256").update(JSON.stringify([userId, browserId, kind])).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function saveConfirmedBrowserBrief(client: SupabaseClient, userId: string, input: {
  browserBriefId: string; goal: string; sourceCourseId?: string; targetKnowledge: CourseCreationBrief["targetKnowledge"];
}) {
  const sessionId = associatedId(userId, input.browserBriefId, "course-creator-session");
  const messageId = associatedId(userId, input.browserBriefId, "course-creator-brief");
  if (input.sourceCourseId) {
    const result = await client.from("courses").select("id").eq("id", input.sourceCourseId).eq("lifecycle", "published").maybeSingle();
    if (!dataOrThrow(result.data, result.error, "Reference Course lookup")) throw new ApiError(422, "source_course_unavailable", "参考课程已不可用。");
  }
  const session = await client.from("assistant_sessions").upsert({
    id: sessionId, user_id: userId, source: "browser-course-creator", title: input.goal.slice(0, 80),
  }, { onConflict: "id", ignoreDuplicates: true });
  dataOrThrow(session.data, session.error, "Confirmed browser brief session");
  const brief: CourseCreationBrief = {
    type: "course_creation_brief", schemaVersion: 1, briefId: input.browserBriefId, planningId: input.browserBriefId,
    planningMessageId: messageId, goal: input.goal, targetKnowledge: input.targetKnowledge,
    sourceCourseId: input.sourceCourseId, referenceMaterialIntent: "none",
  };
  const write = await client.from("assistant_messages").upsert({
    id: messageId, session_id: sessionId, role: "assistant", content: "已确认的课程设计简报",
    structured_content: brief, context_snapshot: { workspace: "courses", experienceMode: "design" },
  }, { onConflict: "id", ignoreDuplicates: true });
  dataOrThrow(write.data, write.error, "Confirmed browser brief write");
  const result = await client.from("assistant_messages").select("structured_content").eq("id", messageId).eq("session_id", sessionId).maybeSingle();
  const row = dataOrThrow(result.data, result.error, "Confirmed browser brief lookup");
  if (!row || row.structured_content?.sourceCourseId !== input.sourceCourseId) {
    throw new ApiError(409, "browser_brief_conflict", "这份简报已关联其他参考课程，请打开已保存的草稿。");
  }
  return messageId;
}
