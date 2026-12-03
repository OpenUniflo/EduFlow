import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { parseJsonEventStream } from "ai";
import { z } from "zod";
import type { LlmEnvironment } from "./env.js";
import { createServerSupabase } from "./supabase.js";

type Row = Record<string, unknown>;
type Outcome = "succeeded" | "failed" | "interrupted";
export type AssistantTurnTrace = { ownerId: string; sessionId?: string; refreshResource?: () => void; turnId: string };
export const assistantTurnTrace = new AsyncLocalStorage<AssistantTurnTrace>();

interface RequestJournal {
  start(row: Row): Promise<void>;
  finish(id: string, row: Row): Promise<void>;
}

const journal: RequestJournal = {
  async start(row) {
    const { error } = await createServerSupabase().from("model_request_usage").insert(row);
    if (error) throw new Error("Could not record model request start");
  },
  async finish(id, row) {
    const { error } = await createServerSupabase().from("model_request_usage").update(row).eq("request_id", id).eq("status", "started");
    if (error) throw new Error("Could not record model request outcome");
  }
};

function record(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
}

function safeId(value: unknown) {
  return typeof value === "string" && /^[\w./:-]{1,256}$/.test(value) ? value : undefined;
}

function providerIdentity(config: LlmEnvironment) {
  const origin = new URL(config.llmBaseUrl).origin;
  if (origin === "https://api.deepseek.com") return "deepseek";
  if (origin === "https://opencode.ai") return "opencode";
  return "openai-compatible";
}

class Receipt {
  fields: Row = {};
  terminal = false;
  errorCode?: string;

  observe(payload: unknown) {
    const item = record(payload);
    const id = safeId(item.id);
    if (id && !this.fields.provider_request_id) this.fields.provider_request_id = id;
    const usage = record(item.usage);
    const details = record(usage.prompt_tokens_details ?? usage.input_tokens_details);
    const counters: Row = {
      input_tokens: usage.prompt_tokens ?? usage.input_tokens,
      output_tokens: usage.completion_tokens ?? usage.output_tokens,
      cache_read_tokens: usage.prompt_cache_hit_tokens ?? details.cached_tokens ?? usage.cache_read_input_tokens,
      cache_miss_tokens: usage.prompt_cache_miss_tokens,
      cache_write_tokens: usage.cache_creation_input_tokens ?? details.cache_write_tokens
    };
    for (const [key, value] of Object.entries(counters)) {
      if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) this.fields[key] = value;
    }
    const amount = usage.cost;
    if (typeof amount === "number" && Number.isFinite(amount) && amount >= 0
      && typeof usage.currency === "string" && /^[A-Z]{3}$/.test(usage.currency)) {
      Object.assign(this.fields, { cost_amount: amount, cost_currency: usage.currency, cost_source: "provider" });
    }
    if (item.error) this.errorCode = "provider_error";
    for (const choice of Array.isArray(item.choices) ? item.choices : []) {
      const reason = record(choice).finish_reason;
      if (typeof reason !== "string" || !reason) continue;
      this.terminal = true;
      if (!["stop", "tool_calls", "function_call"].includes(reason)) {
        this.errorCode = reason === "length" ? "output_truncated" : "provider_finish_error";
      }
    }
  }
}

/** Consume a copy of each chunk only when the SDK requests it. The observer never pulls from the provider. */
function observeEventStream(receipt: Receipt) {
  const input = new TransformStream<Uint8Array, Uint8Array>();
  const writer = input.writable.getWriter();
  const consumed = parseJsonEventStream({ stream: input.readable, schema: z.unknown() })
    .pipeTo(new WritableStream({
      write(event) {
        if (event.success) receipt.observe(event.value);
        else receipt.errorCode = "invalid_provider_event";
      }
    })).catch(() => { receipt.errorCode ??= "invalid_provider_stream"; });
  return {
    async write(chunk: Uint8Array) { await writer.write(chunk); },
    async close() { await writer.close().catch(() => {}); await consumed; }
  };
}

/** Wrap the outbound transport, so SDK retries and tool-loop steps have separate physical request IDs. */
export function meteredAssistantFetch(config: LlmEnvironment, transport: typeof fetch = fetch, store: RequestJournal = journal): typeof fetch {
  const trace = assistantTurnTrace.getStore();
  if (!trace) return transport;
  return async (input, init) => {
    const id = randomUUID();
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    signal?.throwIfAborted();
    await store.start({
      request_id: id, surface: "assistant", owner_user_id: trace.ownerId, session_id: trace.sessionId ?? null,
      turn_id: trace.turnId, provider: providerIdentity(config), model: config.llmModel,
      status: "started", started_at: new Date().toISOString()
    });

    const receipt = new Receipt();
    let finalWrite: Promise<void> | undefined;
    const finish = (status: Outcome, code?: string) => {
      if (!finalWrite) {
        const row = { ...receipt.fields, status, error_code: code ?? null, finished_at: new Date().toISOString() };
        finalWrite = store.finish(id, row).catch(() => store.finish(id, row)).catch(() => {
          // The durable start remains available for reconciliation. A metering failure must not replay a billed request.
          console.error(`assistant_usage_finish_failed request_id=${id}`);
        });
      }
      return finalWrite;
    };
    const complete = () => {
      const error = receipt.errorCode ?? (!receipt.terminal ? "incomplete_response" : undefined);
      return finish(error ? "failed" : "succeeded", error);
    };
    const interrupted = () => finish("interrupted", signal?.reason?.name === "TimeoutError" ? "timeout" : "aborted");

    try {
      signal?.throwIfAborted();
      const res = await transport(input, init);
      receipt.fields.provider_request_id = safeId(res.headers.get("x-request-id")) ?? safeId(res.headers.get("request-id")) ?? null;
      if (!res.ok || !res.headers.get("content-type")?.includes("text/event-stream") || !res.body) {
        const bytes = res.body ? await res.arrayBuffer() : null;
        if (bytes) {
          try { receipt.observe(JSON.parse(new TextDecoder().decode(bytes))); }
          catch { receipt.errorCode = "invalid_provider_response"; }
        }
        if (!res.ok) await finish("failed", `http_${res.status}`);
        else await complete();
        return new Response(bytes, { status: res.status, headers: res.headers, statusText: res.statusText });
      }

      const reader = res.body.getReader();
      const observer = observeEventStream(receipt);
      let closing: Promise<void> | undefined;
      const close = (reason: "eof" | "abort" | "error") => {
        if (!closing) {
          signal?.removeEventListener("abort", onAbort);
          closing = observer.close().then(() => {
            if (reason === "abort") return interrupted();
            if (reason === "error") return finish("failed", "stream_error");
            return complete();
          });
        }
        return closing;
      };
      const onAbort = () => { void reader.cancel().catch(() => {}); void close("abort"); };
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) onAbort();

      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const result = await reader.read();
            if (result.done) {
              await close("eof"); controller.close(); return;
            }
            await observer.write(result.value);
            controller.enqueue(result.value);
          } catch (error) {
            await close(signal?.aborted ? "abort" : "error");
            controller.error(error);
          }
        },
        async cancel(reason) {
          await Promise.all([reader.cancel(reason).catch(() => {}), close("abort")]);
        }
      });
      return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
    } catch (error) {
      if (signal?.aborted) await interrupted();
      else await finish("failed", "network_error");
      throw error;
    }
  };
}
