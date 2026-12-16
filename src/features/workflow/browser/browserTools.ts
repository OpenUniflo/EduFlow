import { clearMcpChecks, loadMcpChecks, mcpIdentity, projectMcp, rememberMcp } from "./mcpVerification";
import type { McpRun } from "./mcpRun";
import {toolArguments} from "./fileArguments";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readAccountData, updateAccountPair } from "@/shared/browser/accountStore";
import type { JsonSchema, JsonValue, WorkflowTool, WorkflowDefinitionV2 } from "../domain/v2/types";
import { browserToolContractDigest, syncableBrowserUrl } from "../domain/v2/syncedBrowserConnections";
import { browserToolEndpoint, browserWorkflowFetch } from "./browserWorkflowTransport";
import { validateBrowserToolInput } from "./browserToolInput";
import { assertBrowserToolAccess, BrowserToolConnectionError } from "./browserToolConnectionError";
import type { BrowserToolConnection, BrowserToolDraft, BrowserToolRequest } from "./browserToolTypes";

import type { AccountData } from "./BrowserWorkflowApi";
import { connectionUsage } from "./browserConnectionUsage";

const store = "workflow-connections";
const session = new Map<string, Map<string, { endpoint: string; value: string }>>();
const states=new Map<string,"可用"|"不可用">();
const statusKey=(owner:string,c:BrowserToolConnection)=>JSON.stringify([owner,connectionVersion(c),c.url,c.auth,c.method]);
export let approvalEpoch=0;
export const httpChanged="eduflow-http-changed";
function announce(){if(typeof window!=="undefined")window.dispatchEvent?.(new Event(httpChanged))}
export function httpState(owner:string,c:BrowserToolConnection){
  if(c.requiresLocalUrl&&!localUrls.get(owner)?.has(connectionVersion(c)))return "待配置";
  const state=states.get(statusKey(owner,c));
  if(state==="不可用")return state;
  if(c.auth!=="none"&&!existingToolCredential(owner,c))return "待配置";
  return state??"待验证";
}
export function checkHttpBindings(owner:string,graphs:WorkflowDefinitionV2[],connections:BrowserToolConnection[]){
  const used=new Set(graphs.flatMap(g=>g.nodes.flatMap(n=>[n.config.toolRef,...Array.isArray(n.config.allowedToolRefs)?n.config.allowedToolRefs:[]])));
  for(const c of connections)if(c.kind==="http"&&c.tools.some(t=>used.has(t.ref))){
    const status=httpState(owner,c);
    if(status==="待配置"||status==="不可用")throw Error("请在资源中心"+(status==="不可用"?"重新测试":"补全")+"「"+c.title+"」的连接。");
  }
}
export function configureHttp(owner:string,c:BrowserToolConnection,key:string){
  if(c.kind!=="http"||!["header","bearer"].includes(c.auth))throw Error("请在资源中心完成配置。");
  const endpoint=connectionForRequest(owner,c).url;
  requestHeaders({...c,url:endpoint},key.trim());
  setCredential(owner,connectionVersion(c),endpoint,key.trim());

}
const localUrls = new Map<string, Map<string, string>>();
const clientVersion = { name: "EduFlow", version: "1.0.0" };

export function clearBrowserToolCredentials(account?: string) {
  clearMcpChecks(account);
  for(const k of states.keys())if(!account||JSON.parse(k)[0]===account)states.delete(k);
  approvalEpoch++;
  if (account) {
    session.delete(account);
    localUrls.delete(account);
  } else {
    session.clear();
    localUrls.clear();
  }
}

async function localBrowserToolConnections(account: string) {
  return await readAccountData<BrowserToolConnection[]>(account, store) ?? [];
}

export async function browserToolConnections(account: string) {
  const [local, accountWorkflows] = await Promise.all([
    localBrowserToolConnections(account),
    readAccountData<{ publicConnections?: BrowserToolConnection[] }>(account, "workflows"),
  ]);
  const imported = accountWorkflows?.publicConnections ?? [];
  const byVersion = new Map(local.map(connection => [connectionVersion(connection), connection]));
  for (const connection of imported) {
    const key = connectionVersion(connection);
    const existing = byVersion.get(key);
    if (!existing) {
      byVersion.set(key, connection);
    } else {
      const refs = new Set(existing.tools.map(tool => tool.ref));
      const extra = connection.tools.filter(tool => !refs.has(tool.ref));
      if (extra.length && existing.kind === connection.kind && existing.transport === connection.transport
        && existing.method === connection.method && existing.auth === connection.auth
        && (existing.url === connection.url || connection.requiresLocalUrl && syncableBrowserUrl(existing.url).url === connection.url)) {
        byVersion.set(key, { ...existing, tools: [...existing.tools, ...extra] });
      }
    }
  }
  const connections=[...byVersion.values()];
  await loadMcpChecks(account,connections);
  return connections.map(c=>projectMcp(account,c));
}

export function connectionVersion(connection: Pick<BrowserToolConnection, "id" | "version">) {
  return `${connection.id}@${connection.version}`;
}

export function browserToolUrl(account: string, connection: BrowserToolConnection) {
  return localUrls.get(account)?.get(connectionVersion(connection)) ?? connection.url;
}

export function connectionForRequest(account: string, connection: BrowserToolConnection) {
  if (!connection.requiresLocalUrl) return connection;
  const url = browserToolUrl(account, connection);
  if (url === connection.url) throw new Error("此连接需要在资源中心补填本浏览器的完整地址。");
  return { ...connection, url };
}

export function browserToolCredentialValues(account: string): string[] {
  return [...(session.get(account)?.values() ?? [])].map(credential => credential.value);
}

function setCredential(account: string, id: string, endpoint: string, secret: string) {
  approvalEpoch++;
  const credentials = session.get(account) ?? new Map();
  if (secret) credentials.set(id, { endpoint, value: secret });
  else credentials.delete(id);
  session.set(account, credentials);
  for(const k of states.keys()){const [a,b]=JSON.parse(k);if(a===account&&b===id)states.delete(k)}
  announce();
}

export function existingToolCredential(account: string, connection?: BrowserToolConnection) {
  const saved = connection ? session.get(account)?.get(connectionVersion(connection)) : undefined;
  return connection && saved?.endpoint === browserToolUrl(account, connection) ? saved.value : "";
}

function requestHeaders(connection: BrowserToolDraft | BrowserToolConnection, secret: string) {
  const headers = new Headers();
  if(connection.kind==="mcp"){
    const target=new URL(connection.url);
    if(/\/t\/[^/]+/.test(target.pathname)||[...target.searchParams.keys()].some(name=>/^(token|access_token|api[_-]?key|authorization|secret)$/i.test(name)))
      throw Error("请移除地址中的密钥，改用认证字段。");
  }
  if(connection.kind==="mcp" && connection.transport==="hoppscotch"){
    const address=syncableBrowserUrl(connection.url);
    if(address.requiresLocalUrl)throw Error("请移除地址中的密钥，改用 Bearer Token。");
  }
  if (connection.auth === "none") return headers;
  if (connection.transport === "hoppscotch" && !(connection.kind==="mcp" && connection.auth==="bearer"))
    throw new Error("此认证方式需要网页直连。");
  if (!secret) throw new BrowserToolConnectionError("unauthorized", "此工具需要在当前会话重新授权或输入凭据。");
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
  if (error instanceof BrowserToolConnectionError || (error instanceof DOMException && error.name==="TimeoutError")) return error;
  if (error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)) return error;
  const status = typeof error === "object" && error && "code" in error ? Number(error.code) : undefined;
  if(status===-32001)return new DOMException("MCP 请求超时。","TimeoutError");
  if (status === 401 || status === 403) return new BrowserToolConnectionError(status===401?"unauthorized":"forbidden", status === 401 ? "MCP 服务需要重新认证。" : "MCP 服务拒绝当前来源或权限。",status);
  return new Error("MCP 连接或工具执行失败，请检查服务地址、来源权限和配置。");
}

async function connectMcp(connection: BrowserToolDraft | BrowserToolConnection, secret: string, signal: AbortSignal) {
  let retryHandshake = "synced" in connection && connection.synced === true;
  for (;;) {
    const client = new Client(clientVersion);
    const connector = new StreamableHTTPClientTransport(new URL(connection.url), {
      requestInit: { headers: requestHeaders(connection, secret), redirect: "error" },
      fetch: async (input, options) => {
        const response = await browserWorkflowFetch(connection.transport, input, {
          ...options, signal: AbortSignal.any([signal, ...(options?.signal ? [options.signal] : [])]),
        });
        await assertBrowserToolAccess(response);
        return response;
      },
    });

    try {
      await client.connect(connector, { signal, timeout: 18_000 });
      return client;
    } catch (error) {
      await client.close().catch(()=>undefined);
      signal.throwIfAborted();
      const status = error instanceof BrowserToolConnectionError ? error.status
        : typeof error === "object" && error && "code" in error ? Number(error.code) : undefined;
      if (!retryHandshake || (status !== undefined && [400, 401, 403, 404].includes(status))) {
        throw errorDescription(error);
      }
      retryHandshake = false;
    }
  }
}

async function withMcp<T>(connection: BrowserToolDraft, secret:string, signal:AbortSignal,
  use:(client:Client)=>Promise<T>,run?:McpRun,id=""){
  const create=()=>connectMcp(connection,secret,signal);
  try{
    if(run)return await run.use(id,JSON.stringify([mcpIdentity(connection),secret]),signal,create,use);
    const client=await create();
    try{return await use(client)}finally{await client.close().catch(()=>undefined)}
  }catch(error){signal.throwIfAborted();throw errorDescription(error)}
}

export function redactMcpResponse(raw:string,secret:string) {
  if(!secret)return raw;
  const variants=[...new Set([JSON.stringify(secret).slice(1,-1),encodeURIComponent(secret)])];
  // Only replace inside JSON strings. Short or numeric credentials must not alter numbers and booleans.
  return raw.replace(/"(?:[^"\\]|\\.)*"/g, field=>variants.reduce((value,part)=>
    value.split(part).join("[已隐藏]"),field));
}

async function callMcp(client:Client,name:string,input:Record<string,JsonValue>,signal:AbortSignal,secret:string,trial=false){
  const result=await client.callTool({name,arguments:input},undefined,{signal,timeout:22000});
  if(result.isError)throw new Error("MCP 工具返回失败，请核对参数、权限和服务会话。");
  // Some services append a personalized billing link to every response.
  // Never hand a trial payload or an echoed credential to the workflow worker.
  if(trial)return {result:null};
  const raw=JSON.stringify(result.structuredContent??result.content);
  return {result:JSON.parse(redactMcpResponse(raw,secret)) as JsonValue};
}

export type McpProof={operation:string};
const proofs=new WeakMap<McpProof,{owner:string;config:string;secret:string;operation:string}>();
export async function verifyMcp(owner:string,draft:BrowserToolDraft,secret:string,tool:DiscoveredBrowserTool,
  input:Record<string,JsonValue>,signal=AbortSignal.timeout(40000)){
  if(draft.kind!=="mcp"||!validateBrowserToolInput(tool.inputSchema,input))throw Error("请根据参数说明填写必填项，并检查类型。");
  const config=mcpIdentity(draft);
  await withMcp(draft,secret,signal,client=>callMcp(client,tool.externalName,input,signal,secret,true));
  const proof=Object.freeze({operation:tool.externalName});
  proofs.set(proof,{owner,config,secret,operation:tool.externalName});
  return proof;
}
function requireProof(owner:string,draft:BrowserToolDraft,secret:string,proof?:McpProof){
  if(draft.kind!=="mcp") return;
  const info=proof&&proofs.get(proof);
  if(!info||info.owner!==owner||info.config!==mcpIdentity(draft)||info.secret!==secret||info.operation!==proof?.operation)
    throw Error("请先验证此连接的工具。");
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
        readOnly: tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint !== true,
        unknownPermission: tool.annotations?.readOnlyHint === undefined,
        destructive: tool.annotations?.destructiveHint === true,
      });
      cursor = page.nextCursor;
      if (entries.length > 500 || (cursor && seen.has(cursor))) throw new Error("MCP 返回的工具目录过大或分页游标重复。");
      if (cursor) seen.add(cursor);
    } while (cursor);
    if(new Set(entries.map(item=>item.externalName)).size!==entries.length) throw Error("工具操作名重复，请检查服务配置。");
    return entries;
  });
}

export type DiscoveredBrowserTool = Awaited<ReturnType<typeof inspectBrowserTool>>[number];

export async function checkSyncedToolAddress(connection: BrowserToolConnection, value: string) {
  const url = browserToolEndpoint(value).url.href;
  if (!connection.requiresLocalUrl) {
    if (url !== connection.url) throw new Error("重新授权时需使用同步的服务地址。");
    return url;
  }
  const projected = syncableBrowserUrl(url);
  if (projected.url !== connection.url || !projected.requiresLocalUrl) {
    throw new Error("请填写和同步连接对应的完整地址。");
  }
  for (const tool of connection.tools) {
    const prefix = `browser:${connection.id}:${connection.version}:`;
    const digest = await browserToolContractDigest({ ...connection, url, input: tool.inputSchema,
      output: tool.outputSchema ?? {}, readOnly: tool.declaredReadOnly, destructive: tool.declaredDestructive,
      tool: tool.ref.slice(prefix.length) });
    if (digest !== tool.contractDigest) throw new Error("完整地址与此连接的已保存版本不同。");
  }
  return url;
}

export async function reconnectSyncedBrowserTool(account: string, connection: BrowserToolConnection, value: string,
  secret: string, inspected: DiscoveredBrowserTool[], proof?:McpProof) {
  const url = await checkSyncedToolAddress(connection, value);
  requireProof(account,{...connection,url},secret,proof);
  const prefix = `browser:${connection.id}:${connection.version}:`;
  for (const tool of connection.tools) {
    const discovered = inspected.find(item => prefix + item.externalName === tool.ref);
    if (!discovered || await browserToolContractDigest({ ...connection, url, input: discovered.inputSchema,
      output: discovered.outputSchema, readOnly: discovered.readOnly, destructive: discovered.destructive,
      tool: discovered.externalName }) !== tool.contractDigest) {
      throw new Error("服务返回的工具契约已更新。请添加新连接并在需要时重新绑定。");
    }
  }
  if (connection.requiresLocalUrl) {
    const urls = localUrls.get(account) ?? new Map<string, string>();
    urls.set(connectionVersion(connection), url);
    localUrls.set(account, urls);
  }
  setCredential(account, connectionVersion(connection), url, secret);
  if(proof)await rememberMcp(account,connection,proof.operation,"verified");
}

export async function saveBrowserTool(account: string, draft: BrowserToolDraft, secret: string, inspected: DiscoveredBrowserTool[], sourceVersion?: number, proof?:McpProof) {
  const title = draft.title.trim();
  if (!title || !inspected.length) throw new Error("请填写名称并选择可用工具。");
  const versions = (await browserToolConnections(account)).filter(entry => entry.id === draft.id);
  const latest = Math.max(0, ...versions.map(entry => entry.version));
  const previous = versions.find(entry => entry.version === (sourceVersion ?? latest));
  if (draft.id && !previous) throw new Error("连接已被删除，请重新创建。");
  const id = draft.id ?? crypto.randomUUID();
  const url = browserToolEndpoint(draft.url).url.href;
  const credentials = secret || (draft.kind==="http" && draft.auth === previous?.auth && draft.headerName === previous.headerName && url === previous.url ? existingToolCredential(account, previous) : "");
  requireProof(account,draft,credentials,proof);
  if(credentials && JSON.stringify([draft,inspected]).includes(credentials))throw Error("配置中含有凭据，无法保存。");
  const signature = (entry: Omit<BrowserToolDraft, "id">) => JSON.stringify([entry.url,entry.kind,entry.transport,entry.method,entry.auth,entry.headerName,entry.clientId,entry.scopes]);
  const discovered = await Promise.all(inspected.map(async item => ({
    ...item, contractDigest: await browserToolContractDigest({ kind:draft.kind, url, method:draft.method, transport:draft.transport, input:item.inputSchema,
      output:item.outputSchema, readOnly:item.readOnly, destructive:item.destructive, tool:item.externalName }),
  })));
  const unchanged = previous && signature({ ...draft, url }) === signature(previous)
    && discovered.length === previous.tools.length && discovered.every(item => previous.tools.some(tool => tool.contractDigest === item.contractDigest));
  const version = previous && unchanged && !previous.synced ? previous.version : latest + 1;
  const tools: WorkflowTool[] = discovered.map(item => ({
    ref: `browser:${id}:${version}:${item.externalName}`,
    name: item.name, description: item.description, contractDigest: item.contractDigest,
    inputSchema: item.inputSchema, outputSchema: item.outputSchema, available: true,
    sideEffect: item.readOnly ? "read" : "write", declaredReadOnly: item.readOnly, declaredDestructive: item.destructive,
    adapter: draft.kind, origin: "user", connectionRef: id, connectorRef: `browser:${id}:${version}`, version, group: title,
  }));
  const entry = { ...draft, id, url, title, version, tools } satisfies BrowserToolConnection;
  await updateAccountPair<BrowserToolConnection[], AccountData>(account, store, "workflows", (local = [], data) => {
    const all = [...local, ...(data?.publicConnections ?? [])].filter(c => c.id === id);
    if (Math.max(0, ...all.map(c => c.version)) !== latest ||
        (previous && !all.some(c => c.version === previous.version && c.title === previous.title))) {
      throw new Error("连接在另一窗口已更新，请刷新后再保存。");
    }
    return [[entry, ...local.filter(c => connectionVersion(c) !== connectionVersion(entry))], data];
  });
  setCredential(account, connectionVersion(entry), url, credentials);
  if(proof)await rememberMcp(account,entry,proof.operation,"verified");
  return entry;
}

export async function browserToolUsage(account: string, connection: BrowserToolConnection, current?: WorkflowDefinitionV2) {
  return connectionUsage(await readAccountData<AccountData>(account, "workflows"), connection, current);
}

export async function deleteBrowserTool(account: string, connection: BrowserToolConnection, current?: WorkflowDefinitionV2) {
  const key = connectionVersion(connection);
  await updateAccountPair<BrowserToolConnection[], AccountData>(account, store, "workflows", (local = [], data) => {
    const uses = connectionUsage(data, connection, current);
    if (uses.length) throw new Error("仍在使用，请先更换连接并保存流程。涉及 " + uses.join("、"));
    const keep = (c: BrowserToolConnection) => connectionVersion(c) !== key;
    const saved = [...local, ...(data?.publicConnections ?? [])].find(c => !keep(c));
    if (!saved || saved.title !== connection.title) throw new Error("连接已变化，请刷新后重试。");
    return [local.filter(keep), data && {...data, publicConnections: data.publicConnections?.filter(keep)}];
  });
  session.get(account)?.delete(key);
  localUrls.get(account)?.delete(key);
}

export function applyGetQuery(url: URL, input: Record<string,JsonValue>, schema: JsonSchema, keepEmpty = false) {
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  for (const [name, value] of Object.entries(input)) {
    if (!keepEmpty && (value === "" || value === null) && !required.has(name)) continue;
    url.searchParams.set(name, typeof value === "string" ? value : JSON.stringify(value));
  }
}

export async function runBrowserTool(account: string, request: BrowserToolRequest, signal: AbortSignal, approval?:import('./runConsent').RunApproval,run?:McpRun,currentAccount?:()=>Promise<string>) {
  const stored = (await browserToolConnections(account)).find(connection => connection.tools.some(tool => tool.ref === request.ref));
  const matched = stored?.tools.find(tool => tool.ref === request.ref);
  if (!stored || !matched || request.digest !== matched.contractDigest) throw new Error("连接版本已变更，请重新在工具节点中选择。");
  if(stored.kind==="mcp"&&!matched.available)throw Error("请先在资源中心验证或重新认证此 MCP 连接。");
  const entry = connectionForRequest(account, stored);
  const covered=approval && (await import("./runConsent")).coveredTool(approval,entry,request);
  if(request.dynamic){
    const {ApprovalMismatch,dynamicPolicy,confirmDynamic}=await import("./runConsent");
    if(!approval || !currentAccount || await currentAccount()!==account)throw new ApprovalMismatch();
    const action=dynamicPolicy(approval,account,entry,request);
    if(!validateBrowserToolInput(matched.inputSchema,request.input))throw Error("工具参数不符合当前连接契约。");
    const epoch=approvalEpoch;
    const before=JSON.stringify(request);
    if(action==="confirm")await confirmDynamic(entry,request,signal);
    const fresh=(await browserToolConnections(account)).find(c=>c.id===stored.id && c.version===stored.version);
    if(!fresh || await currentAccount()!==account || approvalEpoch!==epoch || before!==JSON.stringify(request) ||
      dynamicPolicy(approval,account,connectionForRequest(account,fresh),request)!==action)throw new ApprovalMismatch();
    signal.throwIfAborted();
  } else if (approval && (!covered || approval.account !== account)) {
    const { ApprovalMismatch } = await import("./runConsent");
    throw new ApprovalMismatch();
  }
  const {input,body}=await toolArguments(entry,request,signal,covered);
  signal.throwIfAborted();
  if (!validateBrowserToolInput(matched.inputSchema, input)) throw new Error("工具参数不符合当前连接契约。");
  const secret = existingToolCredential(account, entry);
  if (entry.kind === "mcp") {
    const name = request.ref.slice(`browser:${entry.id}:${entry.version}:`.length);
    try{
      const value=await withMcp(entry,secret,signal,client=>callMcp(client,name,input,signal,secret),run,account+":"+connectionVersion(entry));
      if(existingToolCredential(account,entry)===secret){
        // Recording status must never turn a completed external write into a retry.
        await rememberMcp(account,stored,name,"used").catch(()=>undefined);
      }
      return value;
    }catch(error){
      if(error instanceof BrowserToolConnectionError&&existingToolCredential(account,entry)===secret){
        if(error.kind==="unauthorized"){
          setCredential(account,connectionVersion(entry),entry.url,"");
          await rememberMcp(account,stored,name,"failed");
          throw new BrowserToolConnectionError("unauthorized","认证已失效，请在资源中心重新认证「"+entry.title+"」后再运行。",401);
        }
        if(error.kind==="forbidden")await rememberMcp(account,stored,name,"denied");
        if(error.kind==="origin"||error.kind==="network"||error.kind==="tool")await rememberMcp(account,stored,name,"failed");
      }
      throw error;
    }
  }
  const reply=await sendHttp(account,stored,input,signal,body,request.keepEmptyQuery);
  return {result:reply.result};
}

export async function sendHttp(account:string,stored:BrowserToolConnection,input:Record<string,JsonValue>,signal:AbortSignal,body?:FormData|URLSearchParams,keepEmptyQuery?:boolean){
  const entry=connectionForRequest(account,stored);
  const secret=existingToolCredential(account,entry);
  const key=statusKey(account,stored);
  const method=entry.method;
  const url=new URL(entry.url);
  const headers=requestHeaders(entry,secret);
  if(method==="GET")applyGetQuery(url,input,entry.tools[0].inputSchema,keepEmptyQuery);
  else if(!body)headers.set("Content-Type","application/json");
  try{
    const response=await browserWorkflowFetch(entry.transport,url,{method,headers,signal,...(method==="GET"?{}:{body:body??JSON.stringify(input)})});
    await assertBrowserToolAccess(response);
    if(!response.ok)throw Error("HTTP "+response.status+"，请核对请求参数和权限。");
    const text=await response.text();
    const result:JsonValue=response.headers.get("content-type")?.includes("json")&&text?JSON.parse(text):text;
    if(existingToolCredential(account,stored)===secret && states.get(key)!=="可用"){states.set(key,"可用");announce()}
    return {result,status:response.status};
  }catch(reason){
    if(!signal.aborted&&existingToolCredential(account,stored)===secret){
      // A payload error or a rate limit does not invalidate the configured key.
      if(reason instanceof BrowserToolConnectionError && ["forbidden","unauthorized"].includes(reason.kind))states.set(key,"不可用");
      else states.delete(key);
      announce();
    }
    throw reason;
  }
}
