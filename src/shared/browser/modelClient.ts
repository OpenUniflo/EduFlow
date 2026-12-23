import { readAccountData, updateAccountData } from "./accountStore";
import { modelEndpoint } from "./modelEndpoint";
import { deployment } from "./deploymentFeatures";
import { browserModels } from "./release";
import { browserModelBindingKey, forgetModelProviderKeys, legacyBrowserModelRef, providerKey, readModelProviderLibrary, type BrowserModelBinding } from "./modelProviderStore";

export { modelEndpoint } from "./modelEndpoint";

export type BrowserModelSettings = { endpoint: string; model: string };
type ModelCredentials = BrowserModelSettings & { key: string };
export type BrowserModelConfiguration = ModelCredentials & { rememberKey?: boolean; cloudSync?: boolean };

export type BrowserModelSource = "local" | "cloud";
export type BrowserModelCopies = {
  local?: BrowserModelConfiguration;
  cloud?: ModelCredentials;
  source?: BrowserModelSource;
  cloudUnavailable: boolean;
};

export class BrowserModelCloudUnavailable extends Error {
  constructor() {
    super("暂时无法读取云端模型配置。请重试，或在设置中切换到此浏览器。");
    this.name = "BrowserModelCloudUnavailable";
  }
}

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

function readCloudBrowserModelConfiguration(accountId: string, refresh = false) {
  const cached = cloudReads.get(accountId);
  if (!refresh && cached && cached.expiresAt > Date.now()) return cached.result;
  // The workflow worker also imports this module. Account APIs may use window during initialization.
  const result = import("../api/apiClient").then(async ({ apiRequest, ApiRequestError }) => {
    try {
      const { configuration } = await apiRequest<{ configuration: ModelCredentials | null }>(cloudSettingsPath, {
        cache: "no-store", headers: accountHeaders(accountId), signal: AbortSignal.timeout(8_000),
      });
      return configuration;
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 404 && error.code === "MODEL_SYNC_DISABLED") return null;
      throw error;
    }
  }).catch((error) => {
    if (cloudReads.get(accountId)?.result === result) cloudReads.delete(accountId);
    throw error;
  });
  cloudReads.set(accountId, { expiresAt: Date.now() + cloudCacheLifetime, result });
  return result;
}

function readBrowserModelSource(accountId: string) {
  return readAccountData<BrowserModelSource>(accountId, "model-source");
}

export function selectBrowserModelSource(accountId: string, source: BrowserModelSource) {
  return updateAccountData<BrowserModelSource>(accountId, "model-source", () => source);
}

export async function readBrowserModelCopies(accountId: string, refresh = false): Promise<BrowserModelCopies> {
  const [local, preference, cloud] = await Promise.all([
    readLocalBrowserModelConfiguration(accountId),
    readBrowserModelSource(accountId),
    deployment.browserModelSyncEnabled ? readCloudBrowserModelConfiguration(accountId, refresh).catch(() => undefined) : null,
  ]);
  const source = preference === "local" && local
    ? "local" : cloud ? "cloud" : cloud === null && local ? "local" : undefined;
  return { local, cloud: cloud ?? undefined, source, cloudUnavailable: cloud === undefined };
}

export async function removeLocalBrowserModelConfiguration(accountId: string) {
  await updateAccountData<StoredBrowserModelSettings | undefined>(accountId, "model-settings", () => undefined);
  sessionKeys.delete(accountId);
  await selectBrowserModelSource(accountId, "cloud");
}

export async function readLegacyBrowserModelConfiguration(accountId: string): Promise<BrowserModelConfiguration | undefined> {
  const [local, preference] = await Promise.all([
    readLocalBrowserModelConfiguration(accountId), readBrowserModelSource(accountId),
  ]);
  if (!deployment.browserModelSyncEnabled || (preference === "local" && local)) return local;
  try {
    const cloud = await readCloudBrowserModelConfiguration(accountId);
    return cloud ? { ...cloud, cloudSync: true } : local;
  } catch {
    throw new BrowserModelCloudUnavailable();
  }
}

export async function readBrowserModelConfiguration(accountId: string): Promise<BrowserModelConfiguration | undefined> {
  if (!browserModels) return readLegacyBrowserModelConfiguration(accountId);
  const library = await readModelProviderLibrary(accountId);
  if (!library.defaultBinding) return readLegacyBrowserModelConfiguration(accountId);
  const binding = library.defaultBinding;
  const provider = library.providers.find(item => item.ref === binding.providerRef && item.models.includes(binding.modelRef));
  if (!provider) throw new Error("默认模型已停用，请在资源中心选择一个可用的模型。");
  return { endpoint: provider.endpoint, model: binding.modelRef, key: providerKey(accountId, provider) };
}

export async function readBrowserModelEnvironment(account: string) {
  const library = await readModelProviderLibrary(account);
  const legacy = await readLegacyBrowserModelConfiguration(account).catch(() => undefined);
  const providers = [
    ...(legacy ? [{ ref: legacyBrowserModelRef, name: legacy.cloudSync ? "云端模型配置" : "本机配置的模型", modelRefs: [legacy.model] }] : []),
    ...library.providers.map(item => ({ ref: item.ref, name: item.name, modelRefs: item.models })),
  ];
  const defaultBinding = library.defaultBinding ?? (legacy ? { providerRef: legacyBrowserModelRef, modelRef: legacy.model } : undefined);
  return { providers, localProviders: library.providers, defaultBinding, legacy };
}

export async function resolveBrowserWorkflowModels(account: string, bindings: BrowserModelBinding[]) {
  const library = await readModelProviderLibrary(account);
  const legacy = bindings.some(item => item.providerRef === legacyBrowserModelRef)
    ? await readLegacyBrowserModelConfiguration(account) : undefined;
  return Object.fromEntries(bindings.flatMap(({ providerRef, modelRef }) => {
    const pair = browserModelBindingKey(providerRef, modelRef);
    if (providerRef === legacyBrowserModelRef) return legacy?.model === modelRef ? [[pair, legacy] as const] : [];
    const entry = library.providers.find(item => item.ref === providerRef && item.models.includes(modelRef));
    return entry ? [[pair, { endpoint: entry.endpoint, model: modelRef, key: providerKey(account, entry) }] as const] : [];
  })) satisfies Record<string, BrowserModelConfiguration>;
}

export async function saveCloudBrowserModelConfiguration(accountId: string, value: ModelCredentials) {
  const configuration = { endpoint: modelEndpoint(value.endpoint), model: value.model.trim(), key: value.key.trim() };
  if (!deployment.browserModelSyncEnabled) throw new BrowserModelCloudUnavailable();
  const generation = cloudSessionGeneration;
  const { apiRequest } = await import("../api/apiClient");
  await apiRequest(cloudSettingsPath, {
    method: "PUT", headers: accountHeaders(accountId), body: JSON.stringify(configuration),
  });
  if (generation === cloudSessionGeneration) {
    cloudReads.set(accountId, { expiresAt: Date.now() + cloudCacheLifetime, result: Promise.resolve(configuration) });
  }
}

export async function removeCloudBrowserModelConfiguration(accountId: string) {
  if (!deployment.browserModelSyncEnabled) throw new BrowserModelCloudUnavailable();
  const generation = cloudSessionGeneration;
  const { apiRequest } = await import("../api/apiClient");
  await apiRequest(cloudSettingsPath, { method: "DELETE", headers: accountHeaders(accountId) });
  if (generation === cloudSessionGeneration) {
    cloudReads.set(accountId, { expiresAt: Date.now() + cloudCacheLifetime, result: Promise.resolve(null) });
  }
}

export function forgetBrowserModelKey(accountId?: string) {
  cloudSessionGeneration++;
  forgetModelProviderKeys(accountId);
  if (accountId) {
    sessionKeys.delete(accountId);
    cloudReads.delete(accountId);
  } else {
    sessionKeys.clear();
    cloudReads.clear();
  }
}

export { checkBrowserModelConnection, streamBrowserModel } from "./streamBrowserModel";
