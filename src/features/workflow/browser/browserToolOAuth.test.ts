import { afterEach, describe, expect, it, vi } from "vitest";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { authorizeBrowserTool } from "./browserToolOAuth";

vi.mock("@modelcontextprotocol/sdk/client/auth.js", () => ({ auth: vi.fn() }));

function start(delay = 0) {
  vi.useFakeTimers();
  const origin = "https://app.example";
  const popup = { closed: false, close: vi.fn() };
  const events = new EventTarget();
  vi.stubGlobal("location", { origin });
  vi.stubGlobal("window", Object.assign(events, { open: () => popup, setInterval, clearInterval, setTimeout, clearTimeout }));
  vi.stubGlobal("fetch", async (request: Request) => {
    await new Promise(resolve => setTimeout(resolve, delay));
    request.signal.throwIfAborted();
    return new Response();
  });
  vi.mocked(auth).mockImplementation(async (provider, options) => {
    if (!options.authorizationCode) return "REDIRECT";
    await options.fetchFn!("https://issuer.example/token");
    await provider.saveTokens({ access_token: "test-token", token_type: "Bearer" });
    return "AUTHORIZED";
  });

  const result = authorizeBrowserTool({
    title: "Test", kind: "mcp", url: "https://tools.example/mcp", transport: "direct", method: "POST", auth: "oauth",
  });
  const state = vi.mocked(auth).mock.calls[0][0].state!();
  function reply(overrides: { origin?: string; source?: object; state?: string; denied?: boolean; code?: string } = {}) {
    const { origin: from = origin, source = popup, ...data } = overrides;
    events.dispatchEvent(Object.assign(new Event("message"), {
      origin: from, source, data: { type: "browser-tool-authorization", state, code: "test-code", ...data },
    }));
  }
  return { popup, reply, result };
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("browser tool OAuth", () => {
  it.each([0, 1050, 3000])("allows the callback to close while the exchange takes %i ms", async delay => {
    const { popup, reply, result } = start(delay);
    reply();
    popup.closed = true;
    const check = expect(result).resolves.toBe("test-token");
    await vi.advanceTimersByTimeAsync(delay + 1);
    await check;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores callbacks with the wrong origin, source or state", async () => {
    const { reply, result } = start();
    reply({ origin: "https://other.example" });
    reply({ source: {} });
    reply({ state: "unrelated" });
    await vi.advanceTimersByTimeAsync(700);
    expect(auth).toHaveBeenCalledTimes(1);
    reply();
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe("test-token");
  });

  it("cancels if the user closes the popup before a valid response", async () => {
    const { popup, reply, result } = start();
    reply({ state: "unrelated" });
    popup.closed = true;
    const check = expect(result).rejects.toThrow("已取消授权");
    await vi.advanceTimersByTimeAsync(650);
    await check;
    expect(auth).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([{ denied: true }, { code: "" }])("does not exchange a denied or empty callback %j", async response => {
    const { reply, result } = start();
    reply(response);
    await expect(result).rejects.toThrow("未授予");
    expect(auth).toHaveBeenCalledTimes(1);
  });

  it("keeps the deadline active during token exchange", async () => {
    const { popup, reply, result } = start(181_000);
    reply();
    popup.closed = true;
    const check = expect(result).rejects.toThrow("授权超时");
    await vi.advanceTimersByTimeAsync(181_001);
    await check;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("expires after three minutes and closes the popup", async () => {
    const { popup, result } = start();
    const check = expect(result).rejects.toThrow("授权超时");
    await vi.advanceTimersByTimeAsync(180_000);
    await check;
    expect(popup.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports token exchange failure without exposing provider details", async () => {
    const { reply, result } = start();
    vi.mocked(auth).mockRejectedValueOnce(new Error("invalid_grant"));
    reply();
    await expect(result).rejects.toThrow("获取访问令牌失败");
  });
});
