import { afterEach, expect, it, vi } from "vitest";
import { streamBrowserModel } from "./streamBrowserModel";

afterEach(() => { vi.unstubAllGlobals(); });

it("uses an opaque OpenCode session only on the provider host", async () => {
  const sent: Headers[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    sent.push(new Headers(init.headers));
    return new Response("unavailable", { status: 400 });
  });
  const run = (sessionKey?: string, host = "opencode.ai") => streamBrowserModel({
    configuration: { endpoint: "https://" + host + "/inference/go/openai/v1", key: "test", model: "test" },
    sessionKey, messages: [{role: "user", content: "test"}],
  });
  for (const session of ["one", "one", "two", undefined, undefined])
    await expect(run(session)).rejects.toThrow();
  await expect(run("one", "opencode.ai.example.org")).rejects.toThrow();
  const ids = sent.map(h => h.get("x-opencode-session"));
  expect(ids).toHaveLength(6);
  for (const id of ids.slice(0,5)) expect(id).toMatch(/^[a-f0-9]{32}$/);
  expect(ids[0]).toBe(ids[1]);
  expect(ids[0]).not.toBe(ids[2]);
  expect(ids[3]).not.toBe(ids[4]);
  expect(ids[5]).toBeNull();
});
