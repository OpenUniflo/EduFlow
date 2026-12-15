import { auth, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { BrowserToolDraft } from "./browserToolTypes";
import { browserToolEndpoint, browserWorkflowFetch } from "./browserWorkflowTransport";

const callbackParameter = "browser-tool-authorization";

export function finishBrowserToolAuthorization(): boolean {
  const url = new URL(location.href);
  if (!url.searchParams.has(callbackParameter)) return false;
  const data = { type: callbackParameter, code: url.searchParams.get("code"), state: url.searchParams.get("state"), denied: url.searchParams.has("error") };
  history.replaceState(null, "", location.pathname);
  window.opener?.postMessage(data, location.origin);
  window.close();
  return true;
}

export async function authorizeBrowserTool(draft: BrowserToolDraft, challenge?: URL) {
  if (draft.transport !== "direct") throw new Error("服务商登录授权需要网页直连。");
  browserToolEndpoint(draft.url);
  const redirect = new URL("/", location.origin);
  redirect.searchParams.set(callbackParameter, "1");
  const popup = window.open("", "_blank", "popup,width=520,height=720");
  if (!popup) throw new Error("浏览器关闭了登录窗口，请允许此站弹窗后重试。");
  const state = crypto.randomUUID();
  const waiting = new AbortController();
  const timer = window.setTimeout(() => waiting.abort(new Error("授权超时，请重新连接。")), 180_000);
  const closeWatch = window.setInterval(() => {
    if (popup.closed) waiting.abort(new Error("登录窗口已关闭，已取消授权。"));
  }, 650);
  let client: OAuthClientInformationMixed | undefined = draft.clientId ? { client_id: draft.clientId } : undefined;
  let tokens: OAuthTokens | undefined;
  let verifier = "";
  const options: OAuthClientProvider = {
    redirectUrl: redirect,
    clientMetadata: {
      client_name: "EduFlow",
      redirect_uris: [redirect.href],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    state: () => state,
    clientInformation: () => client,
    saveClientInformation: (value) => { client = value; },
    tokens: () => tokens,
    saveTokens: (value) => { tokens = value; },
    saveCodeVerifier: value => { verifier = value; },
    codeVerifier: () => verifier,
    redirectToAuthorization(url) {
      if (url.protocol !== "https:") throw new Error("服务商的授权页必须使用 HTTPS。");
      popup.location.replace(url.href);
    },
  };
  const code = new Promise<string>((resolve, reject) => {
    waiting.signal.addEventListener("abort", () => reject(waiting.signal.reason), { once: true });
    window.addEventListener("message", event => {
      if (event.source !== popup || event.origin !== location.origin || event.data?.type !== callbackParameter || event.data.state !== state) return;
      if (event.data.denied || typeof event.data.code !== "string" || !event.data.code.trim()) {
        reject(new Error("服务商未授予所需权限。"));
        return;
      }
      // The callback closes its own popup. Only the overall deadline applies during exchange.
      window.clearInterval(closeWatch);
      resolve(event.data.code);
    }, { signal: waiting.signal });
  });
  void code.catch(() => undefined);
  const fetchFn = (input: RequestInfo | URL, init?: RequestInit) => browserWorkflowFetch(draft.transport, input, {
    ...init, signal: AbortSignal.any([waiting.signal, ...(init?.signal ? [init.signal] : [])]),
  });
  const common = { serverUrl: draft.url, ...(challenge ? { resourceMetadataUrl: challenge } : {}), scope: draft.scopes?.join(" ") || undefined, fetchFn };
  let exchanging = false;
  try {
    if (await auth(options, common) === "REDIRECT") {
      const authorizationCode = await code;
      exchanging = true;
      await auth(options, { ...common, authorizationCode });
    }
    waiting.signal.throwIfAborted();
    if (!tokens?.access_token) throw new Error("服务商授权未返回可用的访问令牌。");
    return tokens.access_token;
  } catch (error) {
    waiting.signal.throwIfAborted();
    if (exchanging) throw new Error("获取访问令牌失败，请重新登录授权。");
    if (error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)) throw error;
    throw new Error("未能完成服务商授权，请确认该服务允许网页客户端和此站的回调地址。");
  } finally {
    window.clearInterval(closeWatch);
    window.clearTimeout(timer);
    waiting.abort();
    popup.close();
  }
}
