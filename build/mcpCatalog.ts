import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { isDeepStrictEqual } from "node:util";
import type { Plugin } from "vite";
import { z } from "zod";

const snapshot = z.object({
  updatedAt: z.string().min(1),
  total: z.number().int().nonnegative(),
  categories: z.array(z.object({ key: z.string(), label: z.string(), count: z.number().int().nonnegative() }).passthrough()),
  items: z.array(z.object({ id: z.string().min(1), name: z.string(), title: z.string(), category: z.string() }).passthrough()),
});

function verify(bytes: Buffer, expected: string | undefined) {
  if (!expected || createHash("sha256").update(bytes).digest("hex") !== expected.toLowerCase()) {
    throw new Error("Missing or incorrect MCP catalog SHA-256");
  }
}

export function validateCatalog(first: Buffer, full: Buffer, env: NodeJS.ProcessEnv) {
  verify(first, env.MCP_MARKET_JSON_SHA256);
  verify(full, env.MCP_MARKET_PACK_SHA256);
  const page = snapshot.parse(JSON.parse(first.toString("utf8")));
  const catalog = snapshot.parse(JSON.parse(gunzipSync(full, { maxOutputLength: 128 * 1024 * 1024 }).toString("utf8")));
  if (page.updatedAt !== catalog.updatedAt || page.total !== catalog.total ||
      catalog.items.length !== catalog.total || new Set(catalog.items.map(item => item.id)).size !== catalog.total ||
      !isDeepStrictEqual(page.categories, catalog.categories) ||
      !isDeepStrictEqual(page.items, catalog.items.slice(0, 36))) {
    throw new Error("MCP catalog snapshots do not match");
  }
}

// The two approved inputs are emitted verbatim. Never expose the source directory.
export function mcpCatalog(env: NodeJS.ProcessEnv): Plugin {
  return {
    name: "eduflow-mcp-catalog",
    apply: "build",
    buildStart() {
      const dir = env.MCP_MARKET_DIR;
      if (!dir && env.VITE_EDUFLOW_BROWSER_FIRST !== "true" && !env.MCP_MARKET_JSON_SHA256 && !env.MCP_MARKET_PACK_SHA256) return;
      if (!dir) throw new Error("Browser-first builds require MCP_MARKET_DIR");
      const first = readFileSync(resolve(dir, "mcp-market.json"));
      const full = readFileSync(resolve(dir, "mcp-market.pack"));
      validateCatalog(first, full, env);
      this.emitFile({ type: "asset", fileName: "mcp-market.json", source: first });
      this.emitFile({ type: "asset", fileName: "mcp-market.pack", source: full });
    },
  };
}
