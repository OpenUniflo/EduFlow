import { frontendDemo } from "@/shared/api/previewTransport";
import { browserNetworkAddressSpace } from "@/shared/browser/networkAddressSpace";
import { BrowserToolConnectionError } from "./browserToolConnectionError";

export type BrowserTransport = "direct" | "hoppscotch";

export const hoppscotchStoreLinks = {
  chrome: "https://chromewebstore.google.com/detail/hoppscotch-browser-extens/amknoiejhlmhancpahfcfcfhllgkpbld",
  edge: "https://microsoftedge.microsoft.com/addons/detail/hoppscotch-browser-extens/fiedjkdkhgihoalhlflpdmoheglbpchf",
};

type HoppscotchReply = {
  status: number;
  statusText?: string;
  headers: Record<string, string>;
  responseURL?: string;
  data?: unknown;
};

type HoppscotchHook = {
  getVersion(): { major: number; minor: number };
  sendRequest(config: Record<string, unknown>): Promise<HoppscotchReply>;
};

type HoppscotchWindow = Window & {
  __POSTWOMAN_EXTENSION_HOOK__?: HoppscotchHook;
  __HOPP_EXTENSION_STATUS_PROXY__?: { status?: string };
};

export function hoppscotchStatus(): "missing" | "origin" | "ready" {
  const page = window as HoppscotchWindow;
  if (page.__POSTWOMAN_EXTENSION_HOOK__?.sendRequest) return "ready";
  return page.__HOPP_EXTENSION_STATUS_PROXY__?.status === "unknown-origin" ? "origin" : "missing";
}

function hoppscotchHook(): HoppscotchHook {
  const hook = (window as HoppscotchWindow).__POSTWOMAN_EXTENSION_HOOK__;
  if (!hook?.sendRequest) {
    if (hoppscotchStatus() === "origin") throw new Error("Hoppscotch 已安装。请在扩展的来源列表添加当前网站，然后刷新重试。");
    throw new Error("未检测到 Hoppscotch。请安装官方扩展、允许当前网站，再刷新重试。");
  }
  const version = hook.getVersion();
  if (version.major === 0 && version.minor < 35) throw new Error("Hoppscotch 版本过旧，请通过官方商店更新。");
  return hook;
}

function abortable<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
    void task.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

// The store extension emits uncorrelated replies and shares a cancellation channel.
// Finish draining each reply before sending the next request from this page.
let previous: Promise<unknown> = Promise.resolve();
let unfinished = false;

export function browserToolEndpoint(value: string) {
  const address = value.trim();
  const looksLikeCommand = /^(?:stdio\b|npx\s|uvx\s|pnpm\s|node\s|python[\d.]*\s|bunx\s|docker\s|ssh\s)|["']command["']\s*:|["'](?:transport|type)["']\s*:\s*["']stdio["']/i;
  if (looksLikeCommand.test(address)) {
    throw new BrowserToolConnectionError("protocol", "此服务需要本机运行组件，当前网页无法连接。若服务提供兼容的 HTTPS 接口，请填写该地址。");
  }
  let url: URL;
  try { url = new URL(address); } catch { throw new Error("请输入完整的工具地址。"); }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new BrowserToolConnectionError("protocol", "当前网页不支持此协议。stdio 和原生协议需要本机组件。若服务提供兼容的 HTTPS 接口，请填写该地址。");
  }
  const addressSpace = browserNetworkAddressSpace(url.hostname);
  if (url.protocol === "http:" && !addressSpace) {
    throw new BrowserToolConnectionError("https", "公网接口需要使用 HTTPS。请填写服务商提供的 HTTPS 地址。");
  }
  if (url.username || url.password || url.hash) throw new Error("请将工具凭据设置在专用字段中。");
  return { url, addressSpace };
}

export async function browserWorkflowFetch(transport: BrowserTransport, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (frontendDemo) throw new Error("演示版不连接外部工具。");
  const request = new Request(input, init);
  const { url, addressSpace } = browserToolEndpoint(request.url);
  if (transport === "direct") {
    const options: RequestInit & { targetAddressSpace?: "local" | "loopback" } = { credentials: "omit", redirect: "error" };
    if (addressSpace) options.targetAddressSpace = addressSpace;
    return fetch(request, options).catch((error: unknown) => {
      request.signal.throwIfAborted();
      if (error instanceof TypeError) {
        throw new BrowserToolConnectionError("network", "浏览器未能连接服务。请检查地址和网络，以及服务是否允许当前网页跨域访问。");
      }
      throw error;
    });
  }
  const hook = hoppscotchHook();
  if (unfinished) throw new Error("上一次扩展请求还在等待结果，请稍后重试，或刷新页面重新连接。");
  const deadline = AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]);
  let sent = false;
  const raw = await request.text();
  const reply = previous.then(async () => {
    deadline.throwIfAborted();
    sent = true;
    try {
      const headers = Object.fromEntries(request.headers.entries());
      // The extension receives only the target request, never app session data.
      delete headers.cookie;
      delete headers.origin;
      delete headers.referer;
      try {
        return await hook.sendRequest({ url: url.href, method: request.method, headers, ...(raw ? { data: raw } : {}), wantsBinary: true, withCredentials: false, timeout: 22_000 });
      } catch {
        throw new Error("Hoppscotch 请求失败，请检查目标地址和扩展权限。");
      }
    } finally {
      unfinished = false;
    }
  });
  previous = reply.catch(() => undefined);
  let received: HoppscotchReply;
  try {
    received = await abortable(reply, deadline);
  } catch (error) {
    if (sent && deadline.aborted) unfinished = true;
    if (deadline.aborted && !request.signal.aborted) {
      throw new Error("Hoppscotch 等待超时。工具可能已收到请求，请核对结果后再重试。");
    }
    throw error;
  }
  if (received.responseURL && new URL(received.responseURL).origin !== url.origin) {
    throw new Error("工具返回了跨站跳转，请改用目标服务的正式地址。");
  }
  const headers = new Headers(received.headers);
  const status = received.status;
  if (!Number.isInteger(status) || status < 200 || status > 599) throw new Error("Hoppscotch 返回了无效的 HTTP 响应。");
  // The published hook allocates the decoded buffer before subtracting base64
  // padding. Its text adapter also leaves JSON response data unset.
  const data = received.data instanceof ArrayBuffer
    ? new TextDecoder().decode(received.data).replace(/\0{1,2}$/, "")
    : received.data;
  const body = [204, 205, 304].includes(status) || data == null ? null
    : typeof data === "string" ? data : JSON.stringify(data);
  return new Response(body, { status, statusText: received.statusText, headers });
}
