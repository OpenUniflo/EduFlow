import { redactMcpResponse } from "./browserTools";
import { describe, expect, it, vi } from "vitest";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpRun } from "./mcpRun";
import { syncedBrowserConnectionSchema } from "../domain/v2/syncedBrowserConnections";
import {
  clearMcpChecks,
  mcpStatus,
  projectMcp,
  rememberMcp,
} from "./mcpVerification";
import type { BrowserToolConnection } from "./browserToolTypes";

const config = {
  id: "aae3be35-b2f0-4ca9-b2c1-4420e09dcd77",
  version: 1,
  title: "Demo",
  url: "https://example.org/mcp",
  kind: "mcp",
  auth: "bearer",
  transport: "hoppscotch",
  method: "GET",
  tools: [
    {
      externalName: "read",
      name: "Read",
      input: "{}",
      output: "{}",
      digest: "a".repeat(64),
    },
  ],
};
const c = {
  ...config,
  transport: "direct",
  tools: ["read", "info"].map((op) => ({
    ref: "browser:" + config.id + ":1:" + op,
    available: true,
    contractDigest: op,
  })),
} as BrowserToolConnection;
describe("MCP verification and runtime", () => {
  it("redacts a personalized link before returning results", () => {
    const sample = JSON.stringify({
      content: [
        { text: "data" },
        { text: "https://example.org/?token=demo%2Bkey other demo+key" },
      ],
    });
    const clean = redactMcpResponse(sample, "demo+key");
    expect(JSON.parse(clean).content[0].text).toBe("data");
    expect(clean).not.toContain("demo");
  });
  it("permits the public MCP address and bearer metadata only", () => {
    expect(syncedBrowserConnectionSchema.safeParse(config).success).toBe(true);
    for (const changes of [
      { auth: "oauth" },
      { auth: "header", headerName: "X-Key" },
      { kind: "http" },
      { secret: "example" },
      { requiresLocalUrl: true },
      { url: config.url + "/t/abc" },
      { url: config.url + "?token=abcd" },
    ])
      expect(
        syncedBrowserConnectionSchema.safeParse({ ...config, ...changes })
          .success,
      ).toBe(false);
  });
  it("does not trust a synced available flag, checks versions, account, auth, contract and individual 403s", async () => {
    expect(projectMcp("a", c).tools[0].available).toBe(false);
    await rememberMcp("a", c, "read", "verified");
    expect(projectMcp("a", c).tools.every((t) => t.available)).toBe(true);
    expect(mcpStatus("b", c).state).toBe("待配置");
    for (const change of [
      { version: 2 },
      { auth: "none" as const },
      { url: c.url + "2" },
      { tools: c.tools.slice(0, 1) },
    ])
      expect(mcpStatus("a", { ...c, ...change }).state).toBe("待配置");
    await rememberMcp("a", c, "info", "denied");
    expect(projectMcp("a", c).tools.map((t) => t.available)).toEqual([
      true,
      false,
    ]);
    await rememberMcp("a", c, "read", "failed");
    expect(mcpStatus("a", c).state).toBe("不可用");
    clearMcpChecks("a");
    expect(mcpStatus("a", c).state).toBe("待配置");
  });
  it("serializes calls and isolates workers and contexts", async () => {
    const close = vi.fn(async () => {});
    const make = vi.fn(async () => ({ close }) as unknown as Client);
    const first = new McpRun(),
      second = new McpRun(),
      signal = new AbortController().signal;
    const events: string[] = [];
    const invoke = (run: McpRun, name: string, auth = "one") =>
      run.use("a", auth, signal, make, async (client) => {
        events.push(name);
        await Promise.resolve();
        events.push(name + "!");
        return client;
      });
    const [a, b] = await Promise.all([
      invoke(first, "load"),
      invoke(first, "read"),
    ]);
    expect(a).toBe(b);
    expect(events).toEqual(["load", "load!", "read", "read!"]);
    expect(await invoke(second, "read")).not.toBe(a);
    await expect(invoke(first, "write", "changed")).rejects.toThrow("变更");
    first.close();
    second.close();
    expect(close).toHaveBeenCalledTimes(2);
    await expect(invoke(first, "write")).rejects.toThrow();
  });
});
