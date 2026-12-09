import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { jsonSchema, streamText, tool, type ModelMessage, type ToolSet } from "ai";
import { readAccountData, updateAccountData } from "./accountStore";
import { browserNetworkAddressSpace } from "./networkAddressSpace";
import { modelEndpoint } from "./modelEndpoint";
import { browserFirstRelease } from "./release";
import { ApiRequestError, apiRequest } from "../api/apiClient";

export { modelEndpoint } from "./modelEndpoint";

export type BrowserModelSettings = { endpoint: string; model: string };
type ModelCredentials = BrowserModelSettings & { key: string };
export type BrowserModelConfiguration = ModelCredentials & { rememberKey?: boolean; cloudSync?: boolean };

type StoredBrowserModelSettings = BrowserModelSettings & { rememberedKey?: string };

const sessionKeys = new Map<string, { endpoint: string; key: string }>();
const cloudSettingsPath = "/api/learner?resource=browser-model-settings";
const cloudCacheLifetime = 60_000;
const cloudReads = new Map<string, { expiresAt: number; result: Promise<ModelCredentials | null> }>();
const accountHeaders = (accountId: string) => ({ "X-EduFlow-Account": accountId });
let cloudSessionGeneration = 0;

export async function readBrowserModelSettings(accountId: string): Promise<BrowserModelSettings | undefined> {
  const stored = await readAccountData<StoredBrowserModelSettings>(accountId, "model-settings");
  return stored && { endpoint: stored.endpoint, model: stored.model };
}

export async function saveBrowserModelSettings(accountId: string, value: BrowserModelConfiguration) {
  const endpoint = modelEndpoint(value.endpoint);
  const model = value.model.trim();
  if (!model) throw new Error("请填写模型名称。");
  const key = value.key.trim();
  const rememberKey = Boolean(value.rememberKey && key);
  await updateAccountData<StoredBrowserModelSettings>(accountId, "model-settings", () => ({
    endpoint, model, ...(rememberKey ? { rememberedKey: key } : {}),
  }));
  if (key && !rememberKey) sessionKeys.set(accountId, { endpoint, key });
  else sessionKeys.delete(accountId);
  return { endpoint, model, rememberKey };
}

export async function readLocalBrowserModelConfiguration(accountId: string): Promise<BrowserModelConfiguration | undefined> {
  const settings = await readAccountData<StoredBrowserModelSettings>(accountId, "model-settings");
  if (!settings) return undefined;
  const sessionKey = sessionKeys.get(accountId);
  return {
    endpoint: settings.endpoint,
    model: settings.model,
    key: settings.rememberedKey ?? (sessionKey?.endpoint === settings.endpoint ? sessionKey.key : ""),
    rememberKey: Boolean(settings.rememberedKey),
  };
}

function readCloudBrowserModelConfiguration(accountId: string) {
  const cached = cloudReads.get(accountId);
  if (cached && cached.expiresAt > Date.now()) return cached.result;
  const result = apiRequest<{ configuration: ModelCredentials | null }>(cloudSettingsPath, {
    cache: "no-store", headers: accountHeaders(accountId), signal: AbortSignal.timeout(8_000),
  }).then(({ configuration }) => configuration).catch((error) => {
    if (error instanceof ApiRequestError && error.status === 404) return null;
    if (cloudReads.get(accountId)?.result === result) cloudReads.delete(accountId);
    throw error;
  });
  cloudReads.set(accountId, { expiresAt: Date.now() + cloudCacheLifetime, result });
  return result;
}

export async function readBrowserModelConfiguration(accountId: string): Promise<BrowserModelConfiguration | undefined> {
  const local = await readLocalBrowserModelConfiguration(accountId);
  if (!browserFirstRelease || (typeof navigator !== "undefined" && !navigator.onLine)) return local;
  try {
    const cloud = await readCloudBrowserModelConfiguration(accountId);
    return cloud ? { ...cloud, cloudSync: true } : local;
  } catch (error) {
    if (!local || (error instanceof ApiRequestError && (error.status === 401 || error.status === 409))) throw error;
    return local;
  }
}

export async function saveCloudBrowserModelConfiguration(accountId: string, value: ModelCredentials) {
  const configuration = { endpoint: modelEndpoint(value.endpoint), model: value.model.trim(), key: value.key.trim() };
  const generation = cloudSessionGeneration;
  await apiRequest(cloudSettingsPath, {
    method: "PUT", headers: accountHeaders(accountId), body: JSON.stringify(configuration),
  });
  if (generation === cloudSessionGeneration) {
    cloudReads.set(accountId, { expiresAt: Date.now() + cloudCacheLifetime, result: Promise.resolve(configuration) });
  }
}

export async function removeCloudBrowserModelConfiguration(accountId: string) {
  const generation = cloudSessionGeneration;
  await apiRequest(cloudSettingsPath, { method: "DELETE", headers: accountHeaders(accountId) });
  if (generation === cloudSessionGeneration) {
    cloudReads.set(accountId, { expiresAt: Date.now() + cloudCacheLifetime, result: Promise.resolve(null) });
  }
}

export function forgetBrowserModelKey(accountId?: string) {
  cloudSessionGeneration++;
  if (accountId) {
    sessionKeys.delete(accountId);
    cloudReads.delete(accountId);
  } else {
    sessionKeys.clear();
    cloudReads.clear();
  }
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
