import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { jsonSchema, streamText, tool, type ModelMessage, type ToolSet } from "ai";
import { readAccountData, updateAccountData } from "./accountStore";
import { browserNetworkAddressSpace } from "./networkAddressSpace";

export type BrowserModelSettings = { endpoint: string; model: string };
export type BrowserModelConfiguration = BrowserModelSettings & { key: string };

const sessionKeys = new Map<string, { endpoint: string; key: string }>();

export function modelEndpoint(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error("请填写完整的模型 API 地址。"); }
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && browserNetworkAddressSpace(url.hostname))) || url.username || url.password || url.hash || url.search) {
    throw new Error("请填写 HTTPS API 地址，或本机及局域网的 HTTP 地址。地址中请勿填写凭据或查询参数。");
  }
  return url.href.replace(/\/$/, "").replace(/\/chat\/completions$/, "");
}

export async function readBrowserModelSettings(accountId: string): Promise<BrowserModelSettings | undefined> {
  return readAccountData(accountId, "model-settings");
}

export async function saveBrowserModelSettings(accountId: string, value: BrowserModelConfiguration) {
  const endpoint = modelEndpoint(value.endpoint);
  const model = value.model.trim();
  if (!model) throw new Error("请填写模型名称。");
  await updateAccountData<BrowserModelSettings>(accountId, "model-settings", () => ({ endpoint, model }));
  if (value.key.trim()) sessionKeys.set(accountId, { endpoint, key: value.key.trim() });
  else sessionKeys.delete(accountId);
  return { endpoint, model };
}

export async function readBrowserModelConfiguration(accountId: string): Promise<BrowserModelConfiguration | undefined> {
  const settings = await readBrowserModelSettings(accountId);
  if (!settings) return undefined;
  const sessionKey = sessionKeys.get(accountId);
  return { ...settings, key: sessionKey?.endpoint === settings.endpoint ? sessionKey.key : "" };
}

export function forgetBrowserModelKey(accountId?: string) {
  if (accountId) sessionKeys.delete(accountId);
  else sessionKeys.clear();
}

export async function streamBrowserModel(options: {
  configuration: BrowserModelConfiguration;
  messages: ModelMessage[];
  system?: string;
  signal?: AbortSignal;
  maxOutputTokens?: number;
  tools?: { name: string; description?: string; schema: Record<string, unknown> }[];
  onText?: (text: string) => void;
}) {
  const endpoint = modelEndpoint(options.configuration.endpoint);
  const targetAddressSpace = browserNetworkAddressSpace(new URL(endpoint).hostname);
  const secureFetch: typeof fetch = (input, init) => {
    const options: RequestInit & { targetAddressSpace?: "local" | "loopback" } = {
      ...init, credentials: "omit", redirect: "error", ...(targetAddressSpace ? { targetAddressSpace } : {}),
    };
    return fetch(input, options);
  };
  const provider = createOpenAICompatible({
    name: "browser",
    baseURL: endpoint,
    ...(options.configuration.key ? { apiKey: options.configuration.key } : {}),
    supportsStructuredOutputs: false,
    includeUsage: true,
    fetch: secureFetch,
  });
  const tools: ToolSet = Object.fromEntries((options.tools ?? []).map(entry => [
    entry.name, tool({ description: entry.description, inputSchema: jsonSchema<Record<string, unknown>>(entry.schema) }),
  ]));
  const result = streamText({
    model: provider.chatModel(options.configuration.model),
    system: options.system,
    messages: options.messages,
    abortSignal: options.signal,
    maxOutputTokens: options.maxOutputTokens,
    maxRetries: 0,
    ...(Object.keys(tools).length ? { tools } : {}),
  });
  let text = "";
  for await (const part of result.fullStream) {
    if (part.type === "error") throw part.error;
    if (part.type === "abort") throw new DOMException("已停止生成。", "AbortError");
    if (part.type === "text-delta") {
      text += part.text;
      options.onText?.(part.text);
    }
  }
  const toolCalls = (await result.toolCalls).map(call => ({ id: call.toolCallId, name: call.toolName, arguments: call.input }));
  if (!text.trim() && !toolCalls.length) throw new Error("模型未返回可显示的内容。");
  const usage = await result.usage;
  return { text, toolCalls, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, totalTokens: usage.totalTokens };
}
