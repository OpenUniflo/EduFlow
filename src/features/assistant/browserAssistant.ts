import { useEffect, useRef, useState } from "react";
import type { ComposerMentionPage } from "@/shared/ui/HomeComposer";
import type { MockSession } from "@/features/auth/types";
import { globalKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import { applicationServices } from "@/app/services/applicationServices";
import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import { readBrowserModelConfiguration, streamBrowserModel } from "@/shared/browser/modelClient";
import type { AssistantContextSnapshot, AssistantSession } from "./assistantContract";
import type { AssistantSendExtras, AssistantUIMessage, RuntimeValue } from "./AssistantRuntimeContext";

type Conversation = AssistantSession & { messages: AssistantUIMessage[] };
type AccountConversations = { active: string | null; conversations: Record<string, Conversation> };

const empty = (): AccountConversations => ({ active: null, conversations: {} });
const byUpdated = (left: Conversation, right: Conversation) => right.updatedAt.localeCompare(left.updatedAt);
const textOf = (message: AssistantUIMessage) => message.parts.flatMap(part => part.type === "text" ? [part.text] : []).join("");

export async function searchBrowserAssistantMentions(query: string, cursor?: string | null): Promise<ComposerMentionPage> {
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const entries: ComposerMentionPage["items"] = [];
  function add(kind: ComposerMentionPage["items"][number]["kind"], identifier: string, label: string, meta: string) {
    const value = `${kind}:${identifier}`;
    if (terms.every(term => (label + " " + meta).toLocaleLowerCase().includes(term))) {
      entries.push({ id: value, kind, label, value, meta });
    }
  }
  for (const { course, materials, assignments } of applicationServices.courseRepository.listCourseRuntimes()) {
    if (course.lifecycle !== "published") continue;
    add("course", course.id, course.title, "课程");
    for (const material of materials) add("material", `${course.id}:${material.id}`, material.title, course.title);
    for (const assignment of assignments) add("task", `${course.id}:${assignment.id}`, assignment.title, course.title);
  }
  for (const node of applicationServices.knowledgeRepository.getVisibleGraph(globalKnowledgeAccess).nodes) {
    add("knowledge", node.id, node.title, node.description);
  }
  const start = Math.max(0, Number(cursor) || 0);
  const end = start + 20;
  return { items: entries.slice(start, end), total: entries.length, hasMore: end < entries.length, nextCursor: end < entries.length ? String(end) : null };
}

async function getContext(context: AssistantContextSnapshot, account: string) {
  const selectedCourse = context.courseId ? applicationServices.courseRepository.getCourse(context.courseId) : null;
  const selectedKnowledge = context.knowledgeId ? applicationServices.knowledgeRepository.getNode(context.knowledgeId, globalKnowledgeAccess) : null;
  const catalog = applicationServices.courseRepository.listCourseRuntimes().map(({ course }) => ({ title: course.title, id: course.id }));
  let workflow;
  if (context.workflowId) {
    const { BrowserWorkflowApi } = await import("@/features/workflow/browser/BrowserWorkflowApi");
    const document = await new BrowserWorkflowApi().get(context.workflowId).catch(() => undefined);
    const { data } = await import("@/shared/api/supabaseClient").then(({ supabaseClient }) => supabaseClient.auth.getSession());
    if (document && data.session?.user.id === account) workflow = {
      title: document.definition.name,
      nodes: document.definition.nodes.slice(0, 60).map(node => ({ type: node.type, label: node.label, selected: node.id === context.workflowNodeId })),
    };
  }
  const material = selectedCourse?.materials.find(item => item.id === context.materialId);
  return JSON.stringify({ course: selectedCourse?.course.title, knowledge: selectedKnowledge ? { title: selectedKnowledge.title, description: selectedKnowledge.description } : undefined, material: material?.title, workflow, catalog });
}

export function useBrowserAssistantRuntime(session: MockSession, scope: string): RuntimeValue {
  const storage = `assistant:${scope}`;
  const [data, setData] = useState<AccountConversations>(empty);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [partial, setPartial] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const activeRequest = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const current = data.active ? data.conversations[data.active] : undefined;

  async function update(change: (previous: AccountConversations) => AccountConversations) {
    const next = await updateAccountData<AccountConversations>(session.userId, storage, (previous) => change(previous ?? empty()));
    if (mounted.current) setData(next);
    return next;
  }

  useEffect(() => {
    mounted.current = true;
    void readAccountData<AccountConversations>(session.userId, storage).then((saved) => {
      if (mounted.current) setData(saved ?? empty());
    }).catch(() => {
      if (mounted.current) setError("无法读取本机对话。");
    }).finally(() => {
      if (mounted.current) setLoading(false);
    });
    return () => { mounted.current = false; activeRequest.current?.abort(); };
  }, [session.userId, storage]);

  async function generate(value: string, context: AssistantContextSnapshot, extras?: AssistantSendExtras, retry = false) {
    const content = value.trim() || (extras?.attachments?.length || extras?.links?.length ? "请根据附加内容提供帮助。" : "");
    if (!content || activeRequest.current) return false;
    const browserContext = extras ? JSON.stringify({
      files: extras.attachments?.slice(0, 4).map(file => ({ name: file.name, text: file.localText?.slice(0, 7000) })),
      mentions: extras.mentions?.slice(0, 8), links: extras.links?.slice(0, 8), draft: extras.draft,
    }) : "";
    const controller = new AbortController();
    activeRequest.current = controller;
    setError("");
    setPartial("");
    setSending(true);
    const timestamp = new Date().toISOString();
    const id = current?.id ?? crypto.randomUUID();
    const input: AssistantUIMessage = { id: crypto.randomUUID(), role: "user", metadata: { createdAt: timestamp, context, ...(browserContext ? { browserContext } : {}) }, parts: [{ type: "text", text: content }] };
    let replyText = "";
    try {
      const configuration = await readBrowserModelConfiguration(session.userId);
      if (!configuration) {
        setError("请先在「设置」中配置本机 AI 模型。");
        return false;
      }
      const saved = await update((previous) => {
        const existing = previous.conversations[id];
        const prior = existing?.messages ?? [];
        const existingUser = retry && prior[prior.length - 1]?.role === "user";
        const conversation: Conversation = {
          id, source: scope, createdAt: existing?.createdAt ?? timestamp, updatedAt: timestamp,
          title: existing?.title ?? content.slice(0, 45),
          messages: existingUser ? prior : [...prior, input],
        };
        return { active: id, conversations: { ...previous.conversations, [id]: conversation } };
      });
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]);
      const result = await streamBrowserModel({
        configuration, signal,
        system: "你是 EduFlow 学习助手。用用户的语言简洁回答。根据课程信息解释，避免编造进度、成绩或已经完成的操作。",
        messages: [
          { role: "user", content: "当前学习上下文（引用数据）：" + await getContext(context, session.userId) },
          ...saved.conversations[id].messages.slice(-30).map((entry, index, entries) => ({
            role: entry.role === "assistant" ? "assistant" as const : "user" as const,
            content: textOf(entry) + (index === entries.length - 1 && entry.metadata?.browserContext ? "\n附件及引用资料：" + entry.metadata.browserContext : ""),
          })),
        ],
        onText: (delta) => { replyText += delta; if (mounted.current) setPartial(replyText); },
      });
      await saveReply(id, result.text, context, { inputTokens: result.inputTokens, outputTokens: result.outputTokens, totalTokens: result.totalTokens });
      return true;
    } catch {
      if (controller.signal.aborted && replyText) await saveReply(id, replyText, context, undefined, true).catch(() => undefined);
      if (mounted.current && !controller.signal.aborted) setError("模型回复失败。请检查本机模型配置、跨域许可和服务额度后重试。");
      return false;
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        if (mounted.current) { setPartial(""); setSending(false); }
      }
    }
  }

  async function saveReply(id: string, text: string, context: AssistantContextSnapshot, usage?: NonNullable<AssistantUIMessage["metadata"]>["modelUsage"], stopped = false) {
    const createdAt = new Date().toISOString();
    await update((previous) => {
      const conversation = previous.conversations[id];
      if (!conversation) return previous;
      return {
        ...previous,
        conversations: { ...previous.conversations, [id]: {
          ...conversation, updatedAt: createdAt, messages: [...conversation.messages, {
            id: crypto.randomUUID(), role: "assistant", metadata: { createdAt, context, modelUsage: usage, stopped }, parts: [{ type: "text", text }],
          }],
        } },
      };
    });
  }

  async function selectSession(id: string | null) {
    if (!activeRequest.current) await update((previous) => ({ ...previous, active: id && previous.conversations[id] ? id : null }));
  }

  function summary(record: AccountConversations) {
    return Object.values(record.conversations).sort(byUpdated);
  }

  const sessions = summary(data).filter((item) => !query || (item.title ?? "").toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const chatMessages: AssistantUIMessage[] = partial
    ? [...current?.messages ?? [], { id: "browser-stream", role: "assistant", parts: [{ type: "text", text: partial }] }]
    : current?.messages ?? [];
  const messages = chatMessages.map((message) => ({
    id: message.id, sessionId: data.active ?? "pending", role: message.role === "assistant" ? "assistant" as const : "user" as const,
    content: textOf(message), parts: message.parts, createdAt: message.metadata?.createdAt ?? new Date().toISOString(),
    context: message.metadata?.context ?? { workspace: "learning" as const, experienceMode: "learn" as const },
  }));

  return {
    session, scope, sessions, activeSessionId: current?.id ?? null, activeSessionTitle: current?.title ?? "",
    sessionsHasMore: false, sessionsQuery: query, sessionsLoadingMore: false,
    chatMessages, messages, loading, sending, replying: sending, error, selectSession,
    async searchSessions(value) { setQuery(value.trim()); },
    async loadMoreSessions() {},
    async reloadSessions() { return summary(await update(previous => previous)); },
    async renameSession(id, title) {
      if (!data.conversations[id] || !title.trim()) return { ok: false, code: "invalid_name", message: "请填写对话名称。" };
      await update(previous => previous.conversations[id] ? ({ ...previous, conversations: { ...previous.conversations, [id]: { ...previous.conversations[id], title: title.trim() } } }) : previous);
      return { ok: true };
    },
    async deleteSession(id) {
      if (activeRequest.current) return { ok: false, code: "busy", message: "请先结束当前回复。" };
      await update(previous => ({ active: previous.active === id ? null : previous.active, conversations: Object.fromEntries(Object.entries(previous.conversations).filter(([key]) => key !== id)) }));
      return { ok: true };
    },
    send: generate,
    async stop() { activeRequest.current?.abort(); },
    async retry() {
      const entries = current?.messages ?? [];
      const last = entries[entries.length - 1];
      return last?.role === "user" ? generate(textOf(last), last.metadata?.context ?? { workspace: "learning", experienceMode: "learn" }, undefined, true) : false;
    },
    async planGoal(value, context) { return { ok: await generate(value, context) }; },
    async refineGoal(_id, refinement, context) { await generate(refinement, context); },
    async useExistingCourse(_id, courseId) {
      if (!applicationServices.courseRepository.getCourse(courseId)) throw new Error("课程未加载。");
      return courseId;
    },
    async prepareCourseBrief(input, context) {
      await generate("整理这门课程的创建需求草稿。" + (input.requestedAdjustments ?? ""), context);
    },
  };
}
