import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import Ajv from "ajv";
import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import type { JsonSchema, JsonValue, WorkflowTool } from "../domain/v2/types";
import { browserToolEndpoint, browserWorkflowFetch } from "./browserWorkflowTransport";
import type { BrowserToolConnection, BrowserToolDraft, BrowserToolRequest } from "./browserToolTypes";

const store = "workflow-connections";
const session = new Map<string, Map<string, { endpoint: string; value: string }>>();
const validators = new Ajv({ strict: false });
const clientVersion = { name: "EduFlow", version: "1.0.0" };

export function clearBrowserToolCredentials(account?: string) {
  if (account) session.delete(account);
  else session.clear();
}

export async function browserToolConnections(account: string) {
  return await readAccountData<BrowserToolConnection[]>(account, store) ?? [];
}

function setCredential(account: string, id: string, endpoint: string, secret: string) {
  const credentials = session.get(account) ?? new Map();
  if (secret) credentials.set(id, { endpoint, value: secret });
  else credentials.delete(id);
  session.set(account, credentials);
}

export function existingToolCredential(account: string, connection?: Pick<BrowserToolConnection, "id" | "url">) {
  const saved = connection ? session.get(account)?.get(connection.id) : undefined;
  return saved?.endpoint === connection?.url ? saved?.value ?? "" : "";
}

function requestHeaders(connection: BrowserToolDraft | BrowserToolConnection, secret: string) {
  const headers = new Headers();
  if (connection.auth === "none") return headers;
  if (connection.transport === "hoppscotch") throw new Error("此连接需要凭据，请选择网页直连。");
  if (!secret) throw new Error("此工具需要在当前会话重新授权或输入凭据。");
  if (connection.auth === "header") {
    const name = connection.headerName?.trim() ?? "";
    if (!/^[a-z0-9-]+$/i.test(name) || /^(cookie|origin|referer|host|content-type|accept|sec-|proxy-)/i.test(name)) {
      throw new Error("请输入可用于工具授权的请求头名称。");
    }
    headers.set(name, secret);
  } else headers.set("Authorization", "Bearer " + secret);
  return headers;
}

const jsonRecord = (value: unknown) => JSON.parse(JSON.stringify(value)) as Record<string, JsonValue>;

function errorDescription(error: unknown) {
  if (error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)) return error;
  const status = typeof error === "object" && error && "code" in error ? Number(error.code) : undefined;
  if (status === 401 || status === 403) return new Error(status === 401 ? "MCP 服务需要登录授权。" : "MCP 服务拒绝当前来源或权限。");
  return new Error("MCP 连接或工具执行失败，请检查服务地址、来源权限和配置。");
}

async function withMcp<T>(connection: BrowserToolDraft | BrowserToolConnection, secret: string, signal: AbortSignal,
  use: (client: Client) => Promise<T>) {
  const client = new Client(clientVersion);
  const connector = new StreamableHTTPClientTransport(new URL(connection.url), {
    requestInit: { headers: requestHeaders(connection, secret), redirect: "error" },
    fetch: (input, options) => browserWorkflowFetch(connection.transport, input, {
      ...options, signal: AbortSignal.any([signal, ...(options?.signal ? [options.signal] : [])]),
    }),
  });
  try {
    await client.connect(connector, { signal, timeout: 18_000 });
    return await use(client);
  } catch (error) {
    signal.throwIfAborted();
    throw errorDescription(error);
  } finally {
    await client.close().catch(() => undefined);
  }
}

async function digest(value: unknown) {
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  const result = new Uint8Array(await crypto.subtle.digest("SHA-256", encoded));
  return Array.from(result, byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function inspectBrowserTool(draft: BrowserToolDraft, secret: string, signal = AbortSignal.timeout(30_000)) {
  browserToolEndpoint(draft.url);
  requestHeaders(draft, secret);
  if (draft.kind === "http") {
    const inputSchema: JsonSchema = { type: "object", additionalProperties: true };
    return [{
      name: draft.title, externalName: "http",
      inputSchema, outputSchema: {}, description: undefined, destructive: draft.method === "DELETE",
      readOnly: draft.method === "GET",
    }];
  }
  return withMcp(draft, secret, signal, async client => {
    let cursor: string | undefined;
    const seen = new Set<string>();
    const entries = [];
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined, { signal, timeout: 18_000 });
      for (const tool of page.tools) entries.push({
        name: tool.title ?? tool.name,
        externalName: tool.name,
        description: tool.description,
        inputSchema: jsonRecord(tool.inputSchema) as JsonSchema,
        outputSchema: tool.outputSchema ? jsonRecord(tool.outputSchema) as JsonSchema : {},
        readOnly: tool.annotations?.readOnlyHint === true,
        destructive: tool.annotations?.destructiveHint === true,
      });
      cursor = page.nextCursor;
      if (cursor && (entries.length > 500 || seen.has(cursor))) throw new Error("MCP 返回的工具目录过大或分页游标重复。");
      if (cursor) seen.add(cursor);
    } while (cursor);
    return entries;
  });
}

export type DiscoveredBrowserTool = Awaited<ReturnType<typeof inspectBrowserTool>>[number];
export async function saveBrowserTool(account: string, draft: BrowserToolDraft, secret: string, inspected: DiscoveredBrowserTool[]) {
  const title = draft.title.trim();
  if (!title || !inspected.length) throw new Error("请填写名称并选择可用工具。");
  const previous = (await browserToolConnections(account)).find(entry => entry.id === draft.id);
  if (draft.id && !previous) throw new Error("连接已被删除，请重新创建。");
  const id = draft.id ?? crypto.randomUUID();
  const url = browserToolEndpoint(draft.url).url.href;
  const credentials = secret || (draft.auth === previous?.auth && url === previous?.url ? existingToolCredential(account, previous) : "");
  const signature = (entry: Omit<BrowserToolDraft, "id">) => JSON.stringify([entry.url,entry.kind,entry.transport,entry.method,entry.auth,entry.headerName,entry.clientId,entry.scopes]);
  const discovered = await Promise.all(inspected.map(async item => ({
    ...item, contractDigest: await digest({ kind:draft.kind, url, method:draft.method, transport:draft.transport, input:item.inputSchema,
      output:item.outputSchema, readOnly:item.readOnly, destructive:item.destructive, tool:item.externalName }),
  })));
  const unchanged = previous && signature({ ...draft, url }) === signature(previous)
    && discovered.length === previous.tools.length && discovered.every(item => previous.tools.some(tool => tool.contractDigest === item.contractDigest));
  const version = previous ? previous.version + (unchanged ? 0 : 1) : 1;
  const tools: WorkflowTool[] = discovered.map(item => ({
    ref: `browser:${id}:${version}:${item.externalName}`,
    name: item.name, description: item.description, contractDigest: item.contractDigest,
    inputSchema: item.inputSchema, outputSchema: item.outputSchema, available: true,
    sideEffect: item.readOnly ? "read" : "write", declaredReadOnly: item.readOnly, declaredDestructive: item.destructive,
    adapter: draft.kind, origin: "user", connectionRef: id, connectorRef: `browser:${id}:${version}`, version, group: title,
  }));
  const entry = { ...draft, id, url, title, version, tools } satisfies BrowserToolConnection;
  await updateAccountData<BrowserToolConnection[]>(account, store, (current) => {
    if ((current ?? []).find(item => item.id === id)?.version !== previous?.version) throw new Error("连接在另一窗口已更新，请刷新后再保存。");
    return [...(current ?? []).filter(item => item.id !== id), entry];
  });
  setCredential(account, id, url, credentials);
  return entry;
}

export async function runBrowserTool(account: string, request: BrowserToolRequest, signal: AbortSignal) {
  const entry = (await browserToolConnections(account)).find(connection => connection.tools.some(tool => tool.ref === request.ref));
  const matched = entry?.tools.find(tool => tool.ref === request.ref);
  if (!entry || !matched || request.digest !== matched.contractDigest) throw new Error("连接版本已变更，请重新在工具节点中选择。");
  if (!validators.validate(matched.inputSchema, request.input)) throw new Error("工具参数不符合当前连接契约。");
  const secret = existingToolCredential(account, entry);
  if (entry.kind === "mcp") {
    const name = request.ref.slice(`browser:${entry.id}:${entry.version}:`.length);
    return withMcp(entry, secret, signal, async client => {
      const result = await client.callTool({ name, arguments: request.input }, undefined, { signal, timeout: 22_000 });
      if (result.isError) throw new Error("MCP 工具返回失败，请在服务商检查本次请求。");
      const output = result.structuredContent ?? result.content;
      return { result: JSON.parse(JSON.stringify(output)) as JsonValue };
    });
  }
  const url = new URL(entry.url);
  const method = entry.method;
  const headers = requestHeaders(entry, secret);
  if (method === "GET") {
    for (const [name, value] of Object.entries(request.input)) {
      url.searchParams.set(name, typeof value === "string" ? value : JSON.stringify(value));
    }
  } else headers.set("Content-Type", "application/json");
  const response = await browserWorkflowFetch(entry.transport, url, {
    method, headers, signal, ...(method === "GET" ? {} : { body: JSON.stringify(request.input) }),
  });
  if (!response.ok) throw new Error(`HTTP 工具返回 ${response.status}，请核对服务授权和请求参数。`);
  const text = await response.text();
  let result: JsonValue = text;
  if (response.headers.get("content-type")?.includes("json") && text) result = JSON.parse(text) as JsonValue;
  return { result };
}
