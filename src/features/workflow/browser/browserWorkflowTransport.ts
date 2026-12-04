import { browserNetworkAddressSpace } from "@/shared/browser/networkAddressSpace";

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
  __POSTWOMAN_EXTENSION_STATUS_PROXY__?: { status?: string };
};

export function hoppscotchStatus(): "missing" | "origin" | "ready" {
  const page = window as HoppscotchWindow;
  if (page.__POSTWOMAN_EXTENSION_HOOK__?.sendRequest) return "ready";
  return page.__POSTWOMAN_EXTENSION_STATUS_PROXY__ ? "origin" : "missing";
}

function hoppscotchHook(): HoppscotchHook {
  const hook = (window as HoppscotchWindow).__POSTWOMAN_EXTENSION_HOOK__;
  if (!hook?.sendRequest) throw new Error("请安装 Hoppscotch，并在扩展的来源列表添加当前站点后刷新网页。");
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
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("请输入完整的工具地址。"); }
  const addressSpace = browserNetworkAddressSpace(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && addressSpace)) {
    throw new Error("公网工具须使用 HTTPS，本机和局域网工具可使用 HTTP。");
  }
  if (url.username || url.password || url.hash) throw new Error("请将工具凭据设置在专用字段中。");
  return { url, addressSpace };
}

export async function browserWorkflowFetch(transport: BrowserTransport, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const { url, addressSpace } = browserToolEndpoint(request.url);
  if (transport === "direct") {
    const options: RequestInit & { targetAddressSpace?: "local" | "loopback" } = { credentials: "omit", redirect: "error" };
    if (addressSpace) options.targetAddressSpace = addressSpace;
    return fetch(request, options).catch((error: unknown) => {
      request.signal.throwIfAborted();
      if (error instanceof TypeError) throw new Error("浏览器未能连接工具，请检查地址、网络、以及服务是否允许当前网站跨域访问。");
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
