import { createUIMessageStream, type UIMessageChunk } from "ai";
import { studyDestination, studyPart } from "../../src/features/assistant/presentationContext.js";
import { completedCardRef } from "../../src/features/assistant/assistantCards.js";
import type { TimelinePart } from "./assistantTimeline.js";
import { assistantToolProgressLabel } from "./toolProgress.js";
import { normalizeFollowUps, type FollowUpSuggestion } from "./assistantSuggestions.js";
import type { WriteToolDefinition } from "./plugins/types.js";

type Row = Record<string, unknown>;
const PRESENTATION_TOOLS = new Set(["displayCard", "suggestFollowUps"]);

/** Send the same filtered parts as the history view. Never execute a tool or
 * repeat a transient instruction such as starting evaluation on receipt. */
export function restoredAssistantStream(id: string, parts: TimelinePart[]) {
  return createUIMessageStream({ execute({ writer }) {
    writer.write({ type: "start", messageId: id });
    for (const [index, part] of parts.entries()) {
      if (part.type === "text" && typeof part.text === "string") {
        const textId = String(index);
        writer.write({ type: "text-start", id: textId });
        writer.write({ type: "text-delta", id: textId, delta: part.text });
        writer.write({ type: "text-end", id: textId });
      } else if (part.type === "tool-displayCard" && typeof part.toolCallId === "string") {
        writer.write({ type: "tool-input-available", toolName: "displayCard", toolCallId: part.toolCallId, input: part.input });
        writer.write({ type: "tool-output-available", toolCallId: part.toolCallId, output: part.output });
      } else if (part.type.startsWith("data-")) {
        writer.write(part as UIMessageChunk);
      }
    }
    writer.write({ type: "finish", finishReason: "stop" });
  } });
}

export type AssistantUiTimeline = {
  /** The exact ordered parts that will be persisted and re-read after refresh. */
  recorder: { parts: TimelinePart[] };
  /** Standard AI SDK UI stream transform; no project-specific protocol. */
  transform: TransformStream<UIMessageChunk, UIMessageChunk>;
};

/**
 * Record the model's actual output order: every text block, tool progress and
 * card is kept where it happened. Nothing is removed, merged, reordered or
 * restored later, so the live stream, the persisted parts and a refreshed
 * conversation are the same sequence.
 */
export function createAssistantUiTimeline(options: { writeTools?: Record<string, WriteToolDefinition>; studyContext?: unknown } = {}): AssistantUiTimeline {
  const recorder: { parts: TimelinePart[] } = { parts: [] };
  const textByPart = new Map<string, number>();
  const toolNameByCall = new Map<string, string>();
  const followUps: FollowUpSuggestion[] = [];
  let classNext = studyDestination(options.studyContext);
  let ambiguous = false;

  const transform = new TransformStream<UIMessageChunk, UIMessageChunk>({
    transform(chunk, controller) {
      if (chunk.type === "text-start") {
        textByPart.set(chunk.id, recorder.parts.length);
        recorder.parts.push({ type: "text", text: "" });
        controller.enqueue(chunk);
        return;
      }
      if (chunk.type === "text-delta") {
        const index = textByPart.get(chunk.id);
        if (index !== undefined) {
          const part = recorder.parts[index];
          if (part && part.type === "text") part.text += chunk.delta;
        }
        controller.enqueue(chunk);
        return;
      }
      if (chunk.type === "tool-input-available") {
        const toolName = String(chunk.toolName ?? "");
        toolNameByCall.set(chunk.toolCallId, toolName);
        if (!PRESENTATION_TOOLS.has(toolName)) {
          const part: TimelinePart = { type: "data-tool-progress", data: { toolName, label: assistantToolProgressLabel(toolName) } };
          recorder.parts.push(part);
          controller.enqueue(part as UIMessageChunk);
        }
        controller.enqueue(chunk);
        return;
      }
      if (chunk.type === "tool-output-available") {
        const toolName = toolNameByCall.get(chunk.toolCallId) ?? "";
        if (!chunk.preliminary && !chunk.providerExecuted && (toolName === "getClasswork" || toolName === "getCurrentContext")) {
          const output = chunk.output as Row | undefined;
          const facts = (toolName === "getClasswork" ? output : output?.classroom) as Row | undefined;
          const next = facts?.nextTask as Row | undefined;
          if (output?.error || output?.unavailable || facts?.chooseChapter || facts?.unavailable || next?.chooseChapter) ambiguous = true;
          if (next || facts?.nextPoint) {
            const path = studyDestination(facts);
            if (!path || classNext && classNext !== path) ambiguous = true;
            else classNext = path;
          }
        }
        if (toolName === "displayCard") {
          const card = completedCardRef({ type: "tool-displayCard", output: chunk.output, preliminary: chunk.preliminary });
          if (card) recorder.parts.push({ type: "tool-displayCard", toolCallId: chunk.toolCallId, state: "output-available", input: card, output: { card } });
        }
        if (toolName === "suggestFollowUps") {
          const output = chunk.output && typeof chunk.output === "object" ? chunk.output as Row : {};
          if (Array.isArray(output.suggestions)) {
            for (const suggestion of normalizeFollowUps(output.suggestions)) {
              if (!followUps.some((item) => item.text === suggestion.text)) followUps.push(suggestion);
            }
          }
        }
        const writeTool = options.writeTools?.[toolName];
        if (writeTool) {
          let result: ReturnType<WriteToolDefinition["result"]>;
          try {
            result = writeTool.result(chunk.output);
          } catch {
            result = { ok: false, title: "操作结果未知", detail: "服务端未能读取工具结果，请从任务面板确认" };
          }
          const part: TimelinePart = { type: "data-write-result", data: { id: crypto.randomUUID(), toolName, ...result } };
          recorder.parts.push(part);
          controller.enqueue(part as UIMessageChunk);
        }
        controller.enqueue(chunk);
        return;
      }
      if (chunk.type === "error" || chunk.type === "abort") ambiguous = true;
      if (chunk.type === "tool-output-error" && ["getClasswork","getCurrentContext"].includes(toolNameByCall.get(chunk.toolCallId) ?? "")) ambiguous = true;
      if (chunk.type === "finish") {
        // Report this turn's unique issued destination, without copying the tool
        // payload. A later task detail may have no recommendation of its own.
        if (classNext && !ambiguous && (!chunk.finishReason || chunk.finishReason === "stop")) {
          const part = studyPart(classNext);
          recorder.parts.push(part);
          controller.enqueue(part);
        }
        if (followUps.length) {
          const items = followUps.filter((item, index, all) => all.findIndex((candidate) => candidate.text === item.text) === index).slice(0, 3);
          const part: TimelinePart = { type: "data-follow-ups", data: { items } };
          recorder.parts.push(part);
          controller.enqueue(part as UIMessageChunk);
        }
        controller.enqueue(chunk);
        return;
      }
      controller.enqueue(chunk);
    }
  });

  return { recorder, transform };
}
