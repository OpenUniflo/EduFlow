import { z } from "zod";
import { browserNetworkAddressSpace } from "../../../../shared/browser/networkAddressSpace.js";
import type { JsonSchema, WorkflowTool } from "./types.js";

const sensitiveQuery = /(?:^|[-_])(?:key|token|auth|authorization|signature|sig|credential|password|secret|jwt|session|code)(?:$|[-_])|apikey|accesstoken|accesskey|clientsecret/i;
const opaquePath = /(?:^|\/)(?:[A-Za-z0-9_-]{32,}|eyJ[\w.-]+)(?:\/|$)/;
const opaqueQueryValue = /^(?:Bearer\s|eyJ[\w.-]+|gh[pousr]_|sk[-_]|xox[baprs]-)/i;

export function syncableBrowserUrl(value: string): { url: string; requiresLocalUrl: boolean } {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("连接同步需要有效的公网 HTTPS 地址。"); }
  if (url.protocol !== "https:" || !url.hostname.includes(".") && !url.hostname.startsWith("[")
    || browserNetworkAddressSpace(url.hostname) || /^(?:0\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[::(?:\]|ffff:))/.test(url.hostname)
    || url.username || url.password || url.hash) {
    throw new Error("连接同步需要公网 HTTPS 地址，局域网或本机服务仍可在原浏览器使用。");
  }
  let requiresLocalUrl = opaquePath.test(url.pathname);
  if (requiresLocalUrl) url.pathname = "/";
  for (const [name, value] of [...url.searchParams]) {
    if (!sensitiveQuery.test(name) && !opaqueQueryValue.test(value)) continue;
    url.searchParams.delete(name);
    requiresLocalUrl = true;
  }
  return { url: url.href, requiresLocalUrl };
}

function isPublicEndpoint(value: string) {
  try {
    const projected = syncableBrowserUrl(value);
    return !projected.requiresLocalUrl && projected.url === value;
  } catch {
    return false;
  }
}

function parseSchema(text: string): JsonSchema {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("工具 Schema 必须是对象。");
  return value as JsonSchema;
}

const schemaText = z.string().max(32_768).refine(value => {
  try { parseSchema(value); return true; } catch { return false; }
});

const toolSchema = z.strictObject({
  externalName: z.string().min(1).max(128),
  name: z.string().min(1).max(240),
  description: z.string().max(4000).optional(),
  input: schemaText,
  output: schemaText,
  readOnly: z.boolean().optional(),
  destructive: z.boolean().optional(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});

export const syncedBrowserConnectionSchema = z.strictObject({
  id: z.string().uuid(),
  version: z.number().int().positive().max(2147483647),
  kind: z.enum(["http", "mcp"]),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  title: z.string().min(1).max(240),
  url: z.string().max(2000).refine(isPublicEndpoint),
  requiresLocalUrl: z.boolean().optional(),
  transport: z.enum(["direct", "hoppscotch"]),
  auth: z.enum(["none", "bearer", "header", "oauth"]),
  headerName: z.string().regex(/^[a-z0-9-]{1,120}$/i).optional(),
  clientId: z.string().max(400).optional(),
  scopes: z.array(z.string().min(1).max(240)).max(32).optional(),
  tools: z.array(toolSchema).min(1).max(500),
}).refine(connection => {
  if (connection.transport === "hoppscotch" && (connection.requiresLocalUrl ||
      (connection.auth !== "none" && !(connection.kind==="mcp" && connection.auth==="bearer")) ||
      (connection.kind==="mcp" && (/\/t\/[^/]+/.test(connection.url)||connection.headerName||connection.clientId||connection.scopes)))) return false;
  if (connection.kind === "mcp" && connection.method !== "GET") return false;
  if (connection.auth === "oauth" && connection.kind !== "mcp") return false;
  if (connection.auth === "header" && (!connection.headerName || /^(cookie|origin|referer|host|content-type|accept|sec-|proxy-)/i.test(connection.headerName))) return false;
  if (connection.kind === "http") {
    const tool = connection.tools[0];
    return connection.tools.length === 1 && tool.externalName === "http"
      && tool.readOnly === (connection.method === "GET") && tool.destructive === (connection.method === "DELETE");
  }
  return new Set(connection.tools.map(tool => tool.externalName)).size === connection.tools.length;
});

export type SyncedBrowserConnection = z.infer<typeof syncedBrowserConnectionSchema>;

type ToolContract = Pick<SyncedBrowserConnection, "kind" | "url" | "method" | "transport"> & {
  input: JsonSchema;
  output: JsonSchema;
  readOnly?: boolean;
  destructive?: boolean;
  tool: string;
};

// Schema strings preserve property order across JSONB, including for existing connection digests.
export async function browserToolContractDigest({ kind, url, method, transport, input, output, readOnly, destructive, tool }: ToolContract) {
  const bytes = new TextEncoder().encode(JSON.stringify({ kind, url, method, transport, input, output, readOnly, destructive, tool }));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function syncedBrowserTools(connection: SyncedBrowserConnection): Promise<WorkflowTool[]> {
  const prefix = `browser:${connection.id}:${connection.version}`;
  return Promise.all(connection.tools.map(async tool => {
    const inputSchema = parseSchema(tool.input);
    const outputSchema = parseSchema(tool.output);
    if (!connection.requiresLocalUrl) {
      const digest = await browserToolContractDigest({ ...connection, input: inputSchema, output: outputSchema,
        readOnly: tool.readOnly, destructive: tool.destructive, tool: tool.externalName });
      if (digest !== tool.digest) throw new Error("同步工具的地址或参数与连接契约不一致。");
    }
    return {
      ref: `${prefix}:${tool.externalName}`, name: tool.name, description: tool.description,
      contractDigest: tool.digest, inputSchema, outputSchema, available: true,
      sideEffect: tool.readOnly ? "read" : "write",
      declaredReadOnly: tool.readOnly, declaredDestructive: tool.destructive,
      adapter: connection.kind, origin: "user", connectionRef: connection.id,
      connectorRef: prefix, version: connection.version, group: connection.title,
    };
  }));
}
