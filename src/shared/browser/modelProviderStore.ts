import { readAccountData, updateAccountData } from "./accountStore";
import { modelEndpoint } from "./modelEndpoint";

export const legacyBrowserModelRef = "browser-model";
export type BrowserModelBinding = { providerRef: string; modelRef: string };
export type BrowserModelProvider = { ref: string; name: string; endpoint: string; models: string[]; rememberedKey?: string };
export type BrowserModelProviderDraft = {
  ref?: string; name: string; endpoint: string; models: string[]; key: string; rememberKey: boolean; clearKey?: boolean;
};
type ProviderLibrary = { providers: BrowserModelProvider[]; defaultBinding?: BrowserModelBinding };

const storage = "browser-model-providers";
const empty: ProviderLibrary = { providers: [] };
const keys = new Map<string, Map<string, { endpoint: string; key: string }>>();

export function browserModelBindingKey(providerRef: string, modelRef: string) {
  return JSON.stringify([providerRef, modelRef]);
}

export async function readModelProviderLibrary(account: string): Promise<ProviderLibrary> {
  return await readAccountData<ProviderLibrary>(account, storage) ?? empty;
}

export function providerKey(account: string, connection: BrowserModelProvider) {
  const current = keys.get(account)?.get(connection.ref);
  return connection.rememberedKey ?? (current?.endpoint === connection.endpoint ? current.key : "");
}

export async function saveModelProvider(account: string, draft: BrowserModelProviderDraft) {
  const name = draft.name.trim();
  const endpoint = modelEndpoint(draft.endpoint);
  const models = [...new Set(draft.models.map(model => model.trim()).filter(Boolean))];
  if (!name || !models.length) throw new Error("请填写供应商名称，并至少添加一个模型。");
  const ref = draft.ref ?? `browser-model-${crypto.randomUUID()}`;
  const explicitKey = draft.key.trim();
  let key = explicitKey;
  const saved = await updateAccountData<ProviderLibrary>(account, storage, (existing) => {
    const library = existing ?? empty;
    const previous = library.providers.find(item => item.ref === ref);
    if (draft.ref && !previous) throw new Error("此浏览器中的供应商已变更，请刷新后重试。");
    key = explicitKey || (!draft.clearKey && previous?.endpoint === endpoint ? providerKey(account, previous) : "");
    const item = { ref, name, endpoint, models, ...(draft.rememberKey && key ? { rememberedKey: key } : {}) };
    return { ...library, providers: previous ? library.providers.map(value => value.ref === ref ? item : value) : [...library.providers, item] };
  });
  const session = keys.get(account) ?? new Map();
  if (key && !draft.rememberKey) session.set(ref, { endpoint, key });
  else session.delete(ref);
  keys.set(account, session);
  return saved;
}

export async function setDefaultModelProvider(account: string, binding?: BrowserModelBinding) {
  return updateAccountData<ProviderLibrary>(account, storage, (existing) => {
    const library = existing ?? empty;
    if (binding && !library.providers.some(item => item.ref === binding.providerRef && item.models.includes(binding.modelRef))) {
      throw new Error("所选模型已经停用，请重新选择。");
    }
    return { ...library, defaultBinding: binding };
  });
}

export function forgetModelProviderKeys(account?: string) {
  if (account) keys.delete(account);
  else keys.clear();
}
