import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { validateCatalog } from "../build/mcpCatalog";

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
