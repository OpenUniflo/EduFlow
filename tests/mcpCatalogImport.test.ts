import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { loadCatalog, validateCatalog } from "../build/mcpCatalog";

const items = Array.from({ length: 38 }, (_, i) => ({ id: String(i), name: "sample", title: "Sample", category: "sample" }));
const full = { updatedAt: "2026-01-01", total: items.length, categories: [{ key: "sample", label: "Sample", count: items.length }], items };
const page = { ...full, items: items.slice(0, 36) };
const first = Buffer.from(JSON.stringify(page));
const pack = gzipSync(JSON.stringify(full));
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const pins = { MCP_MARKET_JSON_SHA256: hash(first), MCP_MARKET_PACK_SHA256: hash(pack) };

describe("MCP build inputs", () => {
  it("accepts a verified first page and full snapshot", () => {
    expect(() => validateCatalog(first, pack, pins)).not.toThrow();
  });
  it("rejects missing or wrong checksums", () => {
    expect(() => validateCatalog(first, pack, {})).toThrow(/SHA/);
    expect(() => validateCatalog(first, first, pins)).toThrow(/SHA/);
  });
  it("rejects invalid gzip with a matching checksum", () => {
    expect(() => validateCatalog(first, first, { ...pins, MCP_MARKET_PACK_SHA256: hash(first) })).toThrow();
  });
  it("rejects mismatched first pages even with matching checksums", () => {
    const bad = Buffer.from(JSON.stringify({ ...page, items: [...page.items].reverse() }));
    expect(() => validateCatalog(bad, pack, { ...pins, MCP_MARKET_JSON_SHA256: hash(bad) })).toThrow(/do not match/);
  });
});

describe("private MCP build inputs", () => {
  const origin = "https://example.supabase.co";
  const base = origin + "/storage/v1/object/sign/eduflow-mcp-catalog/v1/hash/mcp-market.";
  const env = { ...pins, SUPABASE_URL: origin, MCP_MARKET_JSON_URL: base + "json?token=sample",
    MCP_MARKET_PACK_URL: base + "pack?token=example" };
  it("allows ordinary CI but requires both inputs in browser builds", async () => {
    await expect(loadCatalog({})).resolves.toBeUndefined();
    await expect(loadCatalog({ VITE_EDUFLOW_BROWSER_RUNTIME: "true" })).rejects.toThrow(/SHA/);
    await expect(loadCatalog({ ...env, MCP_MARKET_JSON_URL: undefined })).rejects.toThrow(/signed/);
  });
  it("rejects other projects, other buckets, mixed versions and redirects", async () => {
    for (const [a, b] of [["example.", "other."], ["eduflow-", "other-"], ["/v1/hash", "/v1/hash2"]]) {
      await expect(loadCatalog({ ...env, MCP_MARKET_JSON_URL: env.MCP_MARKET_JSON_URL.replace(a, b) })).rejects.toThrow();
    }
    for (const status of [302, 403, 410]) {
      await expect(loadCatalog(env, async () => new Response("sample", { status }))).rejects.toThrow(/^MCP catalog download failed for json\. Check access, expiry, size and content type\.$/);
    }
    await expect(loadCatalog(env, async url => { throw Error(String(url)); })).rejects.toThrow(/^(?!.*sample).*download failed/);
  });
  it("accepts only bounded verified responses without following redirects", async () => {
    const result = await loadCatalog(env, async (url, options) => {
      expect(options?.redirect).toBe("error");
      return String(url).includes(".json?") ? Response.json(page) :
        new Response(new Uint8Array(pack), { headers: { "Content-Type": "application/octet-stream" } });
    });
    expect(result).toEqual({ first, full: pack });
    await expect(loadCatalog(env, async () => new Response("oops", { headers: { "Content-Type": "text/html" } }))).rejects.toThrow();
    await expect(loadCatalog(env, async () => new Response(new Uint8Array(2097153), { headers: { "Content-Type": "application/json" } }))).rejects.toThrow();
  });
});
