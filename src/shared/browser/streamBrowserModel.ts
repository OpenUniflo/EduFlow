import { frontendDemo } from "@/shared/api/previewTransport";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { APICallError, jsonSchema, stepCountIs, streamText, tool, type ModelMessage, type ToolSet } from "ai";
import { browserNetworkAddressSpace } from "./networkAddressSpace";
import { modelEndpoint } from "./modelEndpoint";
import type { BrowserModelConfiguration } from "./modelClient";

export async function streamBrowserModel(options: {
  configuration: BrowserModelConfiguration;
  sessionKey?: string;
  messages: ModelMessage[];
  system?: string;
  signal?: AbortSignal;
  maxOutputTokens?: number;
  tools?: { name: string; description?: string; schema: Record<string, unknown>; execute?: (input: Record<string, unknown>) => Promise<unknown> | unknown }[];
  maxSteps?: number;
  disableThinking?: boolean;
  jsonObject?: boolean;
  onText?: (text: string) => void;
  onToolResult?: (result: { id: string; name: string; input: unknown; output: unknown }) => void;
}) {
  if (frontendDemo) throw new Error("演示版不连接外部模型。");
  const endpoint = modelEndpoint(options.configuration.endpoint);
  const hostname = new URL(endpoint).hostname;
  const targetAddressSpace = browserNetworkAddressSpace(hostname);
  const secureFetch: typeof fetch = (input, init) => {
    const options: RequestInit & { targetAddressSpace?: "local" | "loopback" } = {
      ...init, credentials: "omit", redirect: "error", ...(targetAddressSpace ? { targetAddressSpace } : {}),
    };
    return fetch(input, options);
  };
  // Reuse one opaque identifier across tool steps and conversation turns.
  // Never forward account IDs, internal conversation IDs or extra headers to other hosts.
  const headers = hostname === "opencode.ai" ? {
    "x-opencode-session": Array.from(new Uint8Array(await crypto.subtle.digest(
      "SHA-256", new TextEncoder().encode(options.sessionKey || crypto.randomUUID())
    )).subarray(0, 16), byte => byte.toString(16).padStart(2, "0")).join("")
  } : undefined;
  const provider = createOpenAICompatible({
    headers,
    name: "browser",
    baseURL: endpoint,
    ...(options.configuration.key ? { apiKey: options.configuration.key } : {}),
    supportsStructuredOutputs: false,
    includeUsage: true,
    fetch: secureFetch,
  });
  const tools: ToolSet = Object.fromEntries((options.tools ?? []).map((entry) => {
    const definition = { description: entry.description, inputSchema: jsonSchema<Record<string, unknown>>(entry.schema) };
    return [entry.name, entry.execute ? tool({ ...definition, execute: entry.execute }) : tool(definition)];
  }));
  const result = streamText({
    model: provider.chatModel(options.configuration.model),
    system: options.system,
    messages: options.messages,
    abortSignal: options.signal,
    maxOutputTokens: options.maxOutputTokens,
    maxRetries: 0,
    // The SDK default prints the full error, including private request and
    // response data. The fullStream loop below still throws the original.
    onError: ({ error }) => {
      const status = APICallError.isInstance(error) ? error.statusCode : undefined;
      const category = status && Number.isInteger(status) && status >= 400 && status <= 599
        ? `http_${status}` : APICallError.isInstance(error) ? "connection" : "stream";
      console.error(`Browser model request failed reason=${category}`);
    },
    ...(Object.keys(tools).length ? { tools } : {}),
    ...(options.maxSteps ? { stopWhen: stepCountIs(options.maxSteps) } : {}),
    // DeepSeek thinking mode requires replaying every prior private reasoning turn with tools.
    ...(hostname === "api.deepseek.com" ? { providerOptions: { browser: {
      ...(options.maxSteps || options.disableThinking ? { thinking: { type: "disabled" } } : {}),
      ...(options.jsonObject && !Object.keys(tools).length ? { response_format: { type: "json_object" } } : {}),
    } } } : {}),
  });
  let text = "";
  let hasToolResult = false;
  for await (const part of result.fullStream) {
    if (part.type === "error") throw part.error;
    if (part.type === "abort") throw new DOMException("已停止生成。", "AbortError");
    if (part.type === "text-delta") {
      text += part.text;
      options.onText?.(part.text);
    }
    if (part.type === "tool-result") {
      hasToolResult = true;
      options.onToolResult?.({ id: part.toolCallId, name: part.toolName, input: part.input, output: part.output });
    }
  }
  const toolCalls = (await result.toolCalls).map(call => ({ id: call.toolCallId, name: call.toolName, arguments: call.input }));
  if (!text.trim() && !toolCalls.length && !hasToolResult) throw new Error("模型未返回可显示的内容。");
  const usage = await result.totalUsage;
  return { text, toolCalls, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, totalTokens: usage.totalTokens };
}

/** Some providers charge reasoning tokens before producing the first visible delta. */
export function checkBrowserModelConnection(configuration: BrowserModelConfiguration) {
  return streamBrowserModel({
    configuration,
    messages: [{ role: "user", content: "Reply with OK." }],
    maxOutputTokens: 256,
    signal: AbortSignal.timeout(25_000),
  });
}
