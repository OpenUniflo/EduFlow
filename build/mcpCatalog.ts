import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { isDeepStrictEqual } from "node:util";
import type { Plugin } from "vite";
import { z } from "zod";

const snapshot = z.object({
  updatedAt: z.string().min(1),
  total: z.number().int().positive(),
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

const limits = { json: 2 * 1024 * 1024, pack: 32 * 1024 * 1024 };
type Part = keyof typeof limits;

function signedInput(env: NodeJS.ProcessEnv, part: Part) {
  const raw = part === "json" ? env.MCP_MARKET_JSON_URL : env.MCP_MARKET_PACK_URL;
  // Never attach the original error or URL to build diagnostics.
  const url = raw && URL.canParse(raw) ? new URL(raw) : undefined;
  const prefix = "/storage/v1/object/sign/eduflow-mcp-catalog/";
  const folder = url?.pathname.slice(prefix.length, url.pathname.lastIndexOf("/"));
  if (!url || !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url.origin) ||
      url.origin !== env.SUPABASE_URL?.replace(/\/$/, "") || url.username || url.password || url.hash ||
      !folder || !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(folder) ||
      url.pathname !== prefix + folder + "/mcp-market." + part ||
      url.searchParams.size !== 1 || !url.searchParams.get("token")) {
    throw Error("Expected signed MCP catalog object on the configured Supabase project");
  }
  return { url, folder };
}

async function download(url: URL, part: Part, request: typeof fetch) {
  try {
    const response = await request(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
    const type = response.headers.get("content-type")?.split(";")[0];
    if (response.status !== 200 || !response.body || response.redirected ||
        type !== (part === "json" ? "application/json" : "application/octet-stream") ||
        Number(response.headers.get("content-length")) > limits[part]) throw Error();
    const chunks: Uint8Array[] = [];
    let length = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limits[part]) {
        await reader.cancel();
        throw Error();
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, length);
  } catch {
    throw Error("MCP catalog download failed for " + part + ". Check access, expiry, size and content type.");
  }
}

export async function loadCatalog(env: NodeJS.ProcessEnv, request = fetch) {
  const dir = env.MCP_MARKET_DIR;
  const remote = env.MCP_MARKET_JSON_URL || env.MCP_MARKET_PACK_URL;
  if (!dir && !remote && !env.MCP_MARKET_JSON_SHA256 && !env.MCP_MARKET_PACK_SHA256 &&
      env.VITE_EDUFLOW_BROWSER_FIRST !== "true" && env.VITE_EDUFLOW_BROWSER_RUNTIME !== "true") return;
  if (dir && remote) throw Error("Choose one MCP catalog source");
  if (![env.MCP_MARKET_JSON_SHA256, env.MCP_MARKET_PACK_SHA256].every(pin => pin && /^[a-f0-9]{64}$/i.test(pin))) {
    throw Error("Both MCP catalog SHA-256 pins are required");
  }
  let first: Buffer, full: Buffer;
  if (dir) {
    first = readFileSync(resolve(dir, "mcp-market.json"));
    full = readFileSync(resolve(dir, "mcp-market.pack"));
  } else {
    const json = signedInput(env, "json");
    const pack = signedInput(env, "pack");
    if (json.folder !== pack.folder) throw Error("Mixed MCP catalog versions");
    first = await download(json.url, "json", request);
    full = await download(pack.url, "pack", request);
  }
  if (first.length > limits.json || full.length > limits.pack) throw Error("Oversized MCP catalog");
  validateCatalog(first, full, env);
  return { first, full };
}

// The two approved inputs are emitted verbatim. Never expose the source directory.
export function mcpCatalog(env: NodeJS.ProcessEnv): Plugin {
  return {
    name: "eduflow-mcp-catalog",
    apply: "build",
    async buildStart() {
      const inputs = await loadCatalog(env);
      if (!inputs) return;
      const { first, full } = inputs;
      this.emitFile({ type: "asset", fileName: "mcp-market.json", source: first });
      this.emitFile({ type: "asset", fileName: "mcp-market.pack", source: full });
    },
  };
}
