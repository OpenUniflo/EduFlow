import { frontendDemo, isLoginRequest, previewResponse } from "./previewTransport";
import { acceptsRelease, pairedApiPath, releaseHeader, releaseKey, releaseToken, type ReleaseContract } from "../releaseContract";

declare const __EDUFLOW_RELEASE__: ReleaseContract;
const compiled = typeof __EDUFLOW_RELEASE__ === "undefined" ? undefined : __EDUFLOW_RELEASE__;
const lastConfirmed = "eduflow:last-confirmed-release";
const releaseTimeoutMs = 12_000;
let active: ReleaseContract | undefined;
let checking: Promise<void> | undefined;
let stopped: ReleaseFailure | undefined;
let offlineBoot = false;
let confirmed = false;
let suspend: ((error: ReleaseFailure) => void) | undefined;

export class ReleaseFailure extends Error {
  constructor(message = "页面和服务版本不一致。请刷新页面，核对未同步的内容后继续。") {
    super(message);
    this.name = "ReleaseFailure";
  }
}

// Scope only replaceable projections and retry metadata. Same-contract upgrades
// retain drafts and idempotency keys even if the deployed commit changes.
export function releaseScope() {
  return active && (frontendDemo ? "demo:" : "") + releaseKey(active);
}

/** A map toggle or model change cannot change the ownership of an attempt. */
export function retryScope() {
  const r = active;
  return r && (frontendDemo ? "demo:" : "") + [r.mode,r.target,r.rules,r.api,r.schema,r.storage].join(".");
}

export function releaseCache(name: string) {
  const scope = releaseScope();
  return scope ? name + ":" + scope : name;
}

function halt(error = new ReleaseFailure()): never {
  if (!stopped) {
    stopped = error;
    try { localStorage.removeItem(lastConfirmed); } catch { /* Storage may be disabled. */ }
    suspend?.(error);
  }
  throw stopped;
}

async function discardRefusal(response: Response, deadline: AbortSignal, transport?: AbortController) {
  if (deadline.aborted) return;
  const { headers, status } = response;
  const length = headers.get("Content-Length") ?? "";
  // Native consumption avoids a Chromium cancellation race at EOF. Only buffer
  // a small, unencoded network refusal with an explicit HTTP message length.
  const bounded = response.type === "basic" && [408, 409, 503].includes(status) &&
    headers.get(releaseHeader) === "incompatible" &&
    headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase() === "application/json" &&
    !headers.has("Content-Encoding") && !headers.has("Transfer-Encoding") &&
    /^[1-9]\d{0,3}$/.test(length) && Number(length) <= 4096;
  if (!bounded) {
    const body = response.body;
    if (body && !body.locked) await body.pipeTo(new WritableStream(), { signal: deadline });
    return;
  }

  // The probe already uses its deadline as the fetch signal. A paired request
  // only gets a discard deadline after the response fails the version check.
  const expire = () => transport?.abort(deadline.reason);
  if (transport) deadline.addEventListener("abort", expire, { once: true });
  try { await response.arrayBuffer(); }
  finally { deadline.removeEventListener("abort", expire); }
}

function rejectRelease(response: Response, deadline: AbortSignal, transport?: AbortController): never {
  void discardRefusal(response, deadline, transport).catch(() => undefined);
  return halt();
}

function confirmedOffline(release: ReleaseContract) {
  if (navigator.onLine) return false;
  if (confirmed) return true;
  if (release.storage !== "device") return false;
  try { return localStorage.getItem(lastConfirmed) === releaseKey(release); }
  catch { return false; }
}

async function confirm(release: ReleaseContract) {
  if (confirmedOffline(release)) { offlineBoot = true; return; }
  let response: Response;
  let signal: AbortSignal;
  try {
    signal = AbortSignal.timeout(releaseTimeoutMs);
    response = await fetch("/api/learner?resource=release", {
      method:"GET", credentials:"same-origin", redirect:"error", mode:"same-origin", cache:"no-store",
      signal, headers:{[releaseHeader]:releaseToken(release)}
    });
  } catch {
    if (confirmedOffline(release)) { offlineBoot = true; return; }
    return halt(new ReleaseFailure("暂时无法核对服务版本。请在网络恢复后刷新页面。"));
  }
  const token = response.headers.get(releaseHeader);
  if (!response.ok || !acceptsRelease(release, token)) return rejectRelease(response, signal);
  const remote = await response.json().catch(() => null);
  if (!remote || typeof remote.revision !== "string" || releaseToken(remote) !== token ||
    Object.entries(release).some(([key, value]) => key !== "revision" && remote[key] !== value)) return halt();
  if (stopped) throw stopped;
  offlineBoot = false;
  confirmed = true;
  try { localStorage.setItem(lastConfirmed, releaseKey(release)); } catch { /* Online checks still work. */ }
}

function refresh() {
  if (!active || stopped) return;
  return checking ??= confirm(active).finally(() => { checking = undefined; });
}

// Called by the application entry before loading the session SDK or product.
// Capture-phase wakeups put the barrier in place before any replay listener.
export async function startRelease(input: {
  courses: boolean; atlas: boolean; browserRuntime: boolean; device: boolean; endpoint: string | undefined;
}, onFailure: (error: ReleaseFailure) => void) {
  suspend = onFailure;
  if (!compiled?.courses) {
    if (input.courses || input.atlas) halt();
    return;
  }
  active = compiled;
  const endpoint = compiled.target === "local" ? "http://127.0.0.1:54321" : "https://" + compiled.target + ".supabase.co";
  if (input.endpoint !== endpoint || !input.courses || input.atlas !== compiled.atlas ||
      input.browserRuntime !== compiled.browserRuntime || input.device !== (compiled.storage === "device")) halt();
  const wake = () => { void refresh()?.catch(() => { /* halt has already suspended the app. */ }); };
  window.addEventListener("online", wake, true);
  window.addEventListener("focus", event => { if (event.target === window) wake(); }, true);
  window.addEventListener("pageshow", event => { if (event.persisted) wake(); }, true);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); }, true);
  await refresh();
}

export async function waitForRelease() {
  if (offlineBoot && navigator.onLine) await refresh();
  while (checking) await checking;
  if (stopped) throw stopped;
}

/** Wait for compatibility, without disclosing the app protocol to the SDK,
 * signed object locations or third-party services. */
export const serviceFetch: typeof fetch = async (input, init) => {
  await waitForRelease();
  if (offlineBoot) throw new TypeError("恢复网络后将核对服务版本。");
  if (frontendDemo) {
    const url = new URL(input instanceof Request ? input.url : input, location.origin);
    if (!isLoginRequest(url, init?.method ?? (input instanceof Request ? input.method : "GET"))) {
      return Response.json({message:"演示版仅允许登录和退出。"}, {status:403});
    }
  }
  const response = await fetch(input, init);
  await waitForRelease();
  return response;
};

export const apiFetch: typeof fetch = async (input, init) => {
  if (!active) {
    if (frontendDemo) throw Error("请等待演示环境核验。");
    return fetch(input, init);
  }
  await waitForRelease();
  if (offlineBoot) throw new TypeError("恢复网络后将核对服务版本。");
  const url = new URL(input instanceof Request ? input.url : input, location.origin);
  if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) {
    throw new Error("服务地址不属于当前站点。");
  }
  if (frontendDemo) {
    const request = input instanceof Request ? input : undefined;
    (init?.signal ?? request?.signal)?.throwIfAborted();
    const result = previewResponse(url, init?.method ?? request?.method ?? "GET", init?.body ?? request?.body);
    if (result) return result;
  }
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.set(releaseHeader, releaseToken(active));
  const path = pairedApiPath(url);
  const request = input instanceof Request ? new Request(path, input) : path;
  const transport = new AbortController();
  const caller = init?.signal === undefined && request instanceof Request ? request.signal : init?.signal;
  const signal = caller ? AbortSignal.any([caller, transport.signal]) : transport.signal;
  const response = await fetch(request, { ...init, headers, signal, mode:"same-origin", redirect:"error", cache:"no-store" });
  await waitForRelease();
  if (!acceptsRelease(active, response.headers.get(releaseHeader))) {
    return rejectRelease(response, AbortSignal.timeout(releaseTimeoutMs), transport);
  }
  return response;
};
