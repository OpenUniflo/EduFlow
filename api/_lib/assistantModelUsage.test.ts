import { describe, expect, it, vi } from "vitest";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { streamText } from "ai";
import { assistantTurnTrace, meteredAssistantFetch } from "./assistantModelUsage.js";

const config = { llmApiKey: "mock", llmBaseUrl: "https://api.deepseek.com", llmProvider: "old-label", llmModel: "sample" };
const trace = { ownerId: "owner", sessionId: "session", turnId: "turn" };
const usage = { prompt_tokens: 11, completion_tokens: 3, prompt_cache_hit_tokens: 8, prompt_cache_miss_tokens: 3 };
const encode = (payload: unknown) => new TextEncoder().encode(`data: ${JSON.stringify(payload)}\r\n\r\n`);
const chunk = (content: string | null, finish_reason: string | null) => ({
  id: "chat-request-1", model: "sample", created: 1, object: "chat.completion.chunk",
  choices: [{ index: 0, delta: { content }, finish_reason }]
});
const sse = (body: ReadableStream<Uint8Array>) => new Response(body, { headers: { "content-type": "text/event-stream" } });
const journal = () => ({ start: vi.fn(async (_row: Record<string, unknown>) => {}), finish: vi.fn(async (_id: string, _row: Record<string, unknown>) => {}) });

describe("assistant provider request journal", () => {
  it("counts each actual SDK retry, captures a separate final usage chunk, and keeps messages out of the journal", async () => {
    const db = journal();
    let calls = 0;
    const http = vi.fn(async () => {
      expect(db.start).toHaveBeenCalledTimes(++calls);
      if (calls === 1) return Response.json({ error: { message: "provider secret error detail" } }, {
        status: 503, headers: { "retry-after-ms": "1", "x-request-id": "retry-request" }
      });
      return sse(new ReadableStream({ start(controller) {
        const bytes = encode(chunk("private text", null));
        controller.enqueue(bytes.slice(0, 17)); controller.enqueue(bytes.slice(17));
        controller.enqueue(encode(chunk(null, "stop")));
        controller.enqueue(encode({ id: "chat-request-1", choices: [], usage }));
        controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n")); controller.close();
      } }));
    });
    await assistantTurnTrace.run(trace, async () => {
      const provider = createOpenAICompatible({ name: "test", baseURL: config.llmBaseUrl, includeUsage: true, fetch: meteredAssistantFetch(config, http, db) });
      const reply = streamText({ model: provider(config.llmModel), prompt: "secret question", maxRetries: 1 });
      expect(await reply.text).toBe("private text");
    });
    expect(db.finish).toHaveBeenCalledTimes(2);
    const [first, second] = db.start.mock.calls.map(([row]) => row);
    expect(first.request_id).not.toBe(second.request_id);
    expect(first).toMatchObject({ surface: "assistant", provider: "deepseek", owner_user_id: "owner", session_id: "session", turn_id: "turn" });
    expect(db.finish.mock.calls[0]).toEqual([first.request_id, expect.objectContaining({ status: "failed", error_code: "http_503", provider_request_id: "retry-request" })]);
    expect(db.finish.mock.calls[1]).toEqual([second.request_id, expect.objectContaining({ status: "succeeded", input_tokens: 11, output_tokens: 3, cache_read_tokens: 8, cache_miss_tokens: 3, provider_request_id: "chat-request-1" })]);
    expect(JSON.stringify(db.finish.mock.calls)).not.toMatch(/private text|secret question|secret error/);
  });

  it("finishes a stopped stream without consuming ahead or inventing usage", async () => {
    const db = journal();
    const cancelled = vi.fn();
    const controller = new AbortController();
    const http = async () => sse(new ReadableStream({ start(sink) { sink.enqueue(encode(chunk("a", null))); }, cancel: cancelled }));
    const response = await assistantTurnTrace.run(trace, () => meteredAssistantFetch(config, http, db)("https://api.deepseek.com", { signal: controller.signal }));
    const reader = response.body!.getReader();
    await reader.read();
    controller.abort();
    await reader.read();
    expect(cancelled).toHaveBeenCalledOnce();
    expect(db.finish).toHaveBeenCalledOnce();
    const row = db.finish.mock.calls[0][1];
    expect(row).toMatchObject({ status: "interrupted", error_code: "aborted", provider_request_id: "chat-request-1" });
    expect(row).not.toHaveProperty("input_tokens");
  });

  it("keeps an explicit provider receipt on a truncated JSON generation, without charging unknown endpoints as DeepSeek", async () => {
    const db = journal();
    const http = async () => Response.json({ choices: [{ finish_reason: "length" }], usage: { ...usage, cost: 0.062, currency: "USD" } });
    const custom = { ...config, llmBaseUrl: "https://elsewhere.test/v1", llmProvider: "deepseek" };
    const res = await assistantTurnTrace.run(trace, () => meteredAssistantFetch(custom, http, db)("https://elsewhere.test/v1"));
    expect((await res.json()).choices[0].finish_reason).toBe("length");
    expect(db.start.mock.calls[0][0].provider).toBe("openai-compatible");
    expect(db.finish.mock.calls[0][1]).toMatchObject({ status: "failed", error_code: "output_truncated", cost_amount: 0.062, cost_currency: "USD", cost_source: "provider", input_tokens: 11 });
  });

  it("does not issue a billable request when the start cannot be persisted", async () => {
    const db = journal(); db.start.mockRejectedValueOnce(new Error("database unavailable"));
    const http = vi.fn();
    await expect(assistantTurnTrace.run(trace, () => meteredAssistantFetch(config, http, db)("https://api.deepseek.com"))).rejects.toThrow("database unavailable");
    expect(http).not.toHaveBeenCalled();
  });
});
