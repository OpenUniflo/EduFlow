import { apiFetch } from "@/shared/api/releaseClient";
import { DefaultChatTransport, readUIMessageStream, type UIMessage } from "ai";
import { apiRequest } from "@/shared/api/apiClient";
import { supabaseClient } from "@/shared/api/supabaseClient";
import type { AssistantContextSnapshot, AssistantMessage, AssistantSession, AssistantSessionDetail, CourseCreationBrief } from "./assistantContract";
import type { GoalPlan } from "@/features/course/goal/goalPlanning";
import type { CourseCreatorDesign, CourseCreatorProposal, CourseCreatorStage } from "@/features/course/creation/courseCreator";

export type AssistantSessionPage = { sessions: AssistantSession[]; hasMore: boolean; nextCursor: string | null };

export async function listAssistantSessions(input: { q?: string; cursor?: string | null; limit?: number; source?: string } = {}): Promise<AssistantSessionPage> {
  const params = new URLSearchParams();
  if (input.q?.trim()) params.set("q", input.q.trim());
  if (input.cursor) params.set("cursor", input.cursor);
  if (input.limit) params.set("limit", String(input.limit));
  if (input.source) params.set("source", input.source);
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const page = await apiRequest<AssistantSessionPage>(`/api/assistant${suffix}`);
  return { sessions: page.sessions, hasMore: Boolean(page.hasMore), nextCursor: page.nextCursor ?? null };
}

export function renameAssistantSession(sessionId: string, title: string) {
  return apiRequest<{ session: AssistantSession }>("/api/assistant", {
    method: "POST",
    body: JSON.stringify({ action: "rename-session", sessionId, title })
  });
}

export function deleteAssistantSession(sessionId: string) {
  return apiRequest<{ deleted: true; sessionId: string }>("/api/assistant", {
    method: "POST",
    body: JSON.stringify({ action: "delete-session", sessionId })
  });
}

export function getAssistantSession(sessionId: string) {
  return apiRequest<AssistantSessionDetail>(`/api/assistant?sessionId=${encodeURIComponent(sessionId)}`);
}

export async function getAssistantTimelineMessage(messageId: string) {
  return (await apiRequest<{ message: AssistantMessage }>(`/api/assistant?messageId=${encodeURIComponent(messageId)}`)).message;
}

type StructuredAssistantResult = { sessionId: string; assistantMessage: string; messageId?: string; status?: "ready" | "needs_clarification" | "no_match"; goalStatus?: "ready" | "needs_clarification"; catalogStatus?: "matched" | "no_match" };

export type AssistantGoalResult = StructuredAssistantResult & { plan?: GoalPlan };

export function planAssistantGoal(input: { sessionId?: string; clarificationMessageId?: string; goalText: string; context: AssistantContextSnapshot; source?: string }) {
  return apiRequest<AssistantGoalResult>("/api/assistant", { method: "POST", body: JSON.stringify({ action: "plan-goal", ...input }) });
}

export function refineAssistantGoal(input: { planningMessageId: string; refinement: string; context: AssistantContextSnapshot; source?: string }) {
  return apiRequest<StructuredAssistantResult & { plan?: GoalPlan }>("/api/assistant", { method: "POST", body: JSON.stringify({ action: "refine-goal", ...input }) });
}

export function selectAssistantCourse(input: { expectedUserId: string; activityVersion: string; planningMessageId: string; courseId: string; context: AssistantContextSnapshot; source?: string }) {
  return apiRequest<StructuredAssistantResult & { courseId: string; activityVersion: string; activityMatched: boolean; changed: boolean }>("/api/assistant", { method: "POST", body: JSON.stringify({ action: "use-existing-course", ...input }) });
}

export function prepareAssistantCourseBrief(input: { planningMessageId: string; sourceCourseId?: string; requestedAdjustments?: string; referenceMaterialIntent: "none" | "upload_in_creator"; context: AssistantContextSnapshot; source?: string }) {
  return apiRequest<StructuredAssistantResult & { brief: CourseCreationBrief }>("/api/assistant", { method: "POST", body: JSON.stringify({ action: "prepare-course-brief", ...input }) });
}

export function proposeCourseCreatorAdjustment(input: { briefMessageId: string; stage: CourseCreatorStage; instruction: string; current: CourseCreatorDesign; context: AssistantContextSnapshot }) {
  return apiRequest<{ sessionId: string; intent: "explain" | "edit"; proposal: CourseCreatorProposal }>("/api/assistant", { method: "POST", body: JSON.stringify({ action: "course-creator-proposal", ...input }) });
}

/**
 * Small adapter for the secondary workspace conversation. It reuses the AI
 * SDK transport and UI-message reader instead of decoding the stream by hand.
 */
export async function streamAssistantMessage(input: { sessionId?: string; message: string; context: AssistantContextSnapshot }, onDelta: (delta: string) => void, onSession?: (sessionId: string) => void) {
  const transport = new DefaultChatTransport<UIMessage>({
    api: "/api/assistant",
    headers: async () => {
      const { data } = await supabaseClient.auth.getSession();
      return (data.session?.access_token ? { Authorization: `Bearer ${data.session.access_token}` } : {}) as Record<string, string>;
    },
    body: () => ({ sessionId: input.sessionId, context: input.context }),
    fetch: async (request, init) => {
      const response = await apiFetch(request, init);
      const sessionId = response.headers.get("X-Assistant-Session-Id");
      if (sessionId) onSession?.(sessionId);
      return response;
    }
  });
  const chunks = await transport.sendMessages({
    trigger: "submit-message",
    chatId: input.sessionId ?? "workspace",
    messageId: undefined,
    abortSignal: undefined,
    messages: [{ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: input.message }] }]
  });
  let emitted = 0;
  let text = "";
  for await (const message of readUIMessageStream({ stream: chunks })) {
    text = message.parts.filter((part) => part.type === "text").map((part) => (part as { text: string }).text).join("");
    if (text.length > emitted) {
      onDelta(text.slice(emitted));
      emitted = text.length;
    }
  }
  if (!text.trim()) throw new Error("Assistant returned an empty response");
  return { sessionId: input.sessionId ?? "", text };
}
