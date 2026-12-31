import { workflowTab } from "../workflowTab";
import {mcpStatus} from "./mcpVerification";
import { McpTrial } from "./McpTrial";
import { syncableBrowserUrl } from "../domain/v2/syncedBrowserConnections";
import { useEffect, useRef, useState } from "react";
import {McpPermissions,permission} from "./McpPermissions";
import { Plug, Plus, Search, Blocks, Globe, Library, CloudSun, Database, FileText, ArrowRight } from "lucide-react";
import { useAuth } from "@/features/auth/AuthContext";
import type { JsonValue, McpMarketItem, McpMarketPage } from "../domain/v2/types";
import type { ResourceCreated, ResourceCenterProps } from "../resources/resourceTypes";
import { workflowApiV2 } from "../application/v2/useWorkflowV2Controller";
import { authorizeBrowserTool } from "./browserToolOAuth";
import { BrowserToolConnectionError } from "./browserToolConnectionError";
import { BrowserConnectionRow, replacementPlan } from "./BrowserConnectionRow";
import { verifyMcp, type McpProof, connectionVersion, deleteBrowserTool, browserToolConnections, browserToolUrl, checkSyncedToolAddress, existingToolCredential, inspectBrowserTool, reconnectSyncedBrowserTool, saveBrowserTool, type DiscoveredBrowserTool } from "./browserTools";
import { hoppscotchStatus, hoppscotchStoreLinks } from "./browserWorkflowTransport";
import type { BrowserToolConnection, BrowserToolDraft } from "./browserToolTypes";
import "./browserToolResources.css";

type Props = Pick<ResourceCenterProps,"definition"|"focusTool"|"onReplaceTools"> & {
  kind: BrowserToolDraft["kind"];
  create?: boolean;
  guided?: {draft: BrowserToolDraft; operation?: string; cancel:()=>void};
  onCreated?: ResourceCreated;
  onChanged(): void;
};

const blank = (kind: BrowserToolDraft["kind"]): BrowserToolDraft => ({
  title: "", url: "", kind, transport: "direct", method: "GET", auth: "none",
});

type FailureFeedback = { message: string; action?: "hoppscotch" | "oauth" | "credentials" };

function failure(error: unknown, connection: BrowserToolDraft): FailureFeedback {
  if (error instanceof BrowserToolConnectionError) {
    if (error.kind === "network" && connection.transport === "direct" && (connection.auth === "none"||connection.kind==="mcp"&&connection.auth==="bearer")) {
      return { message: error.message + "可尝试通过 Hoppscotch 连接。", action: "hoppscotch" };
    }
    if (error.kind === "unauthorized") {
      const status = error.status === 401 ? "（401）" : "";
      if (connection.auth === "oauth" || (connection.kind === "mcp" && connection.auth === "none" && error.requiresOAuth)) {
        return { message: `此服务需要登录授权${status}。请到服务商页面登录后重新连接。`, action: "oauth" };
      }
      if (connection.auth === "header" || connection.auth === "bearer") {
        return { message: `此服务需要有效凭据${status}。请填写或更新 API 密钥或令牌后重试。`, action: "credentials" };
      }
    }
    return { message: error.message };
  }
  const message = error instanceof Error && /^[\s\S]{1,240}$/.test(error.message) && /[\u4e00-\u9fff]/.test(error.message)
    ? error.message : "连接未能完成，请检查地址、权限和网络。";
  return { message };
}

export function BrowserToolResources({ kind, create, guided, onCreated, onChanged, definition, focusTool, onReplaceTools }: Props) {
  const { session } = useAuth();
  const owner = session?.userId ?? "";
  const [items, setItems] = useState<BrowserToolConnection[]>([]);
  const [loadingConnections, setLoadingConnections] = useState(true);
  const [connectionLoadError, setConnectionLoadError] = useState(false);
  const [source,setSource] = useState<BrowserToolConnection>();
  const [upgrade,setUpgrade] = useState<{previous:BrowserToolConnection;next:BrowserToolConnection}>();
  const plan = upgrade && definition ? replacementPlan(definition,upgrade.previous,upgrade.next) : undefined;
  const [feedbackItem, setFeedbackItem] = useState<string>();
  const [market, setMarket] = useState<McpMarketPage>();
  const [marketTab, setMarketTab] = useState<"market" | "connected">("market");
  const [marketResultKey, setMarketResultKey] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [marketRetry, setMarketRetry] = useState(0);
  const [details, setDetails] = useState<McpMarketItem>();
  const [marketError, setMarketError] = useState(false);
  const [draft, setDraft] = useState<BrowserToolDraft | null>(() => guided?.draft ?? (create ? blank(kind) : null));
  const [proof,setProof]=useState<McpProof>();
  const [auto,setAuto]=useState(!guided);
  const [savedDraft,setSavedDraft]=useState<BrowserToolDraft>();
  const draftKey="mcp-draft:"+owner;
  useEffect(()=>{
    if(!owner||kind!=="mcp"||guided)return;
    try{
      const saved=JSON.parse(localStorage.getItem(draftKey)??"null");
      if(saved&&typeof saved.title==="string"&&typeof saved.url==="string"&&!syncableBrowserUrl(saved.url).requiresLocalUrl)
        setSavedDraft({...blank("mcp"),title:saved.title,url:saved.url});
    }catch{return}
  },[owner,kind,guided,draftKey]);
  function keepDraft(){
    if(!draft)return;
    try{
      const {url,requiresLocalUrl}=syncableBrowserUrl(draft.url);
      if(requiresLocalUrl||/\/t\//.test(url)||(key&&[draft.title,url].some(t=>t.includes(key))))throw Error();
      const safe={...blank("mcp"),title:draft.title,url};
      localStorage.setItem(draftKey,JSON.stringify(safe));setSavedDraft(safe);
      setDraft(null);setError(undefined);setKey("");setPreview([]);setProof(undefined);setStatus("已暂存名称和公开地址，尚未验证。");
    }catch{setError({message:"暂存仅支持不含密钥的公开 HTTPS 地址。"})}
  }
  const [key, setKey] = useState("");
  const [reconnecting, setReconnecting] = useState<BrowserToolConnection>();
  const [authFilter,setAuthFilter]=useState("");
  const [preview, setPreview] = useState<DiscoveredBrowserTool[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<FailureFeedback>();
  const [search, setSearch] = useState("");
  const [extension, setExtension] = useState(hoppscotchStatus);
  const firstField = useRef<HTMLInputElement>(null);
  const credentialField = useRef<HTMLInputElement>(null);
  const showCatalog = !guided && kind === "mcp";
  const marketKey = JSON.stringify([search, category, authFilter, page, marketRetry]);
  const marketLoading = marketKey !== marketResultKey;
  const edge = /Edg\//.test(navigator.userAgent);

  useEffect(() => {
    let active = true;
    if (owner) void browserToolConnections(owner)
      .then(value => { if (active) {
        setItems(value);
        if (focusTool) {
          setMarketTab("connected");
          const target=value.find(c=>c.kind===kind && c.tools.some(t=>t.ref===focusTool));
          if (target?.kind==="mcp" && mcpStatus(owner,target).state!=="可用") openSynced(target);
          else if (target) open(target);
          else setError({message:"未找到此连接，请重新选择。"});
        }
      } })
      .catch(() => { if (active) setConnectionLoadError(true); })
      .finally(() => { if (active) setLoadingConnections(false); });
    return () => { active = false; };
  }, [owner,focusTool,kind]);

  useEffect(() => {
    if (!showCatalog || marketTab !== "market") return;
    let active = true;
    setMarketError(false);
    void workflowApiV2.mcpMarket({ q: search, category, auth:authFilter, page, limit: 36 }).then(value => {
      if (active) setMarket(value);
    }).catch(() => { if (active) setMarketError(true); })
      .finally(() => { if (active) setMarketResultKey(marketKey); });
    return () => { active = false; };
  }, [showCatalog, marketTab, search, category, authFilter, page, marketKey]);

  const choosingExtension = draft?.transport === "hoppscotch";
  const offeringMcpExtension = !reconnecting && draft?.kind === "mcp" && (draft.auth==="none"||draft.auth==="bearer") && error?.action === "hoppscotch";
  const showExtensionHelp = choosingExtension || offeringMcpExtension || (error?.action==="hoppscotch"&&draft?.auth==="none");
  useEffect(() => {
    if (!showExtensionHelp) return;
    setExtension(hoppscotchStatus());
    const timer = window.setInterval(() => setExtension(hoppscotchStatus()), 900);
    return () => window.clearInterval(timer);
  }, [showExtensionHelp]);

  const draftOpen = Boolean(draft);
  // Wait for React to mount the permissions list after asynchronous discovery.
  useEffect(() => {
    if (preview.length && !guided) {
      firstField.current?.form?.querySelector(".wf-permissions,.wf-mcp-check")?.scrollIntoView?.({block:"start"});
    }
  }, [preview, guided, proof]);

  useEffect(() => { if (draftOpen) firstField.current?.focus(); }, [draftOpen]);

  function open(value: BrowserToolDraft | BrowserToolConnection, copy=false) {
    const original = "version" in value ? value : undefined;
    setProof(undefined);setAuto(!original);
    setSource(copy?undefined:original);
    setUpgrade(undefined);

    // Never persist the synced flag, an old tools array, or a local credential when copying.
    const { title, kind, transport, method, auth, headerName, clientId, scopes } = value;
    setDraft({title:copy?title+" 副本":title,kind,transport,method,auth,headerName,clientId,scopes,
      id:copy?undefined:value.id,url:original?.requiresLocalUrl?"":value.url}); setKey(""); setPreview([]); setSelected([]); setStatus(""); setError(undefined); setFeedbackItem(undefined);
    setReconnecting(undefined);
  }

  function openSynced(connection: BrowserToolConnection) {
    open(connection);
    setDraft(old=>old && {...old,url:browserToolUrl(owner,connection)});
    setReconnecting(connection);
  }

  function patch(value: Partial<BrowserToolDraft>) {
    if (value.title!==undefined && draft?.kind==="mcp") {setDraft(old=>old && {...old,...value});return}
    setProof(undefined);
    if (value.url!==undefined || value.transport!==undefined || value.auth!==undefined || value.headerName!==undefined) setKey("");
    setDraft(old => old ? { ...old, ...value } : old);
    setPreview([]); setSelected([]); setStatus(""); setError(undefined);
  }

  function openMarket(item: McpMarketItem) {
    setDetails(undefined);
    open({
      ...blank("mcp"), title: item.title, url: item.url,
      auth: item.authHint === "oauth" ? "oauth" : item.authHint === "api-key" ? "header" : item.authHint === "bearer" ? "bearer" : "none",
      headerName: item.headerHints.find(header => header.isSecret || header.isRequired)?.name,
      scopes: item.oauthScopes,
    });
  }

  function failed(cause:unknown,connection:BrowserToolDraft){
    const info=failure(cause,connection);
    if(connection.kind==="mcp" && cause instanceof BrowserToolConnectionError && cause.kind==="unauthorized"){
      setProof(undefined);setPreview([]);setKey("");
      const oauth=info.action==="oauth"&&connection.transport==="direct";
      if(connection.auth==="none"){
        setReconnecting(undefined);
        setDraft({...connection,auth:oauth?"oauth":"bearer"});
      }
      setError({message:(cause.status===401?"服务需要认证（401）。":"请完成认证。")+
        (oauth?"请登录后继续。":connection.auth==="none"?"请填写 Token 或选择其他认证方式，再连接并验证工具。":"请检查或更新凭据，再验证工具。")});
      requestAnimationFrame(()=>credentialField.current?.focus());
      return;
    }
    setError(info);
  }

  async function verify(tool:DiscoveredBrowserTool,input:Record<string,JsonValue>){
    if(!draft)return;
    setError(undefined);setStatus("");
    try{
      const ticket=await verifyMcp(owner,draft,key.trim(),tool,input);
      setProof(ticket);
      setStatus("已验证 "+ticket.operation+"。其他工具尚未单独验证。");
    }catch(cause){failed(cause,draft)}
  }

  async function discover(tryExtension = false) {
    if (!draft || busy) return;
    if (tryExtension && !offeringMcpExtension) return;
    const connection = { ...draft, transport: tryExtension ? "hoppscotch" as const : draft.transport };
    if(connection.kind==="mcp"&&tryExtension){
      setAuto(false);setDraft(connection);
    }
    if(connection.kind==="mcp" && connection.transport==="hoppscotch" && !reconnecting){
      connection.headerName=undefined;connection.clientId=undefined;connection.scopes=undefined;
    }
    if (connection.kind === "mcp" && connection.transport === "hoppscotch") {
      if(tryExtension&&connection.auth!=="none"){
        setKey("");setError({message:"连接方式已更改，请重新输入 Token。"});return;
      }
      if(connection.auth==="bearer"&&key.trim()){
        let target;
        try{target=new URL(connection.url).origin}catch{setError({message:"请填写有效的服务地址。"});return}
        if(!window.confirm("将通过 Hoppscotch 扩展向 "+target+" 发送 Bearer Token。凭据只在本次会话中保留，不随工作流同步。确认继续？"))return;
      }
      const available = hoppscotchStatus();
      setExtension(available);
      if (available !== "ready") return;
    }
    setProof(undefined);setBusy(true); setStatus(""); setError(undefined); setPreview([]); setSelected([]);
    try {
      if (reconnecting) connection.url = await checkSyncedToolAddress(reconnecting, connection.url);
      const previous = reconnecting ?? (source && source.url===connection.url && source.auth===connection.auth && source.clientId===connection.clientId && source.headerName===connection.headerName ? source : undefined);
      let credential = key.trim() || (connection.kind==="http"?existingToolCredential(owner, previous):"");
      if (connection.auth === "oauth") {
        credential = await authorizeBrowserTool(connection);
        setKey(credential);
      }
      const tools = await inspectBrowserTool(connection, credential);
      if (connection.kind==="mcp") {
        if(credential&&JSON.stringify(tools).includes(credential))throw Error("工具目录含凭据，已拦截。");
        setDraft(connection);
      }
      setPreview(guided?.operation?[...tools].sort((a,b)=>Number(b.externalName===guided.operation)-Number(a.externalName===guided.operation)):tools);
      setSelected(tools.filter(tool => guided ? guided.operation===tool.externalName && tool.readOnly && !tool.destructive : previous ? previous.tools.some(saved => saved.ref === `browser:${previous.id}:${previous.version}:${tool.externalName}`) : tools.length===1&&tool.readOnly&&!tool.destructive).map(tool => tool.externalName));
      if (connection.kind === "http") setSelected(tools.map(tool => tool.externalName));
      const count = tools.length ? "" : "没有发现可用工具，请检查连接或授权。";
      setStatus(connection.kind === "http" ? "接口配置已检查，可保存后测试。" :
        tryExtension && tools.length ? `已通过 Hoppscotch 连接。${count}` : count);
    } catch (cause) {
      failed(cause, connection);
    } finally { setBusy(false); }
  }

  async function save() {
    if (!draft || !owner || !selected.length || busy || (draft.kind==="mcp"&&!proof)) return;
    setBusy(true); setError(undefined);
    try {
      if (reconnecting) {
        const credential = key.trim() || (draft.kind==="http"?existingToolCredential(owner, reconnecting):"");
        await reconnectSyncedBrowserTool(owner, reconnecting, draft.url, credential, preview,proof);
        setItems(await browserToolConnections(owner));
        setDraft(null); setProof(undefined); setReconnecting(undefined); setKey(""); setPreview([]); setSelected([]);
        setFeedbackItem(connectionVersion(reconnecting));
        setStatus(`「${reconnecting.title}」已在此浏览器配置。`);
        onChanged();
        return;
      }
      if(draft.kind==="mcp"){
        const chosen=preview.filter(t=>selected.includes(t.externalName));
        const writes=chosen.filter(t=>permission(t)==="可能写入").length;
        const unknown=chosen.filter(t=>permission(t)==="权限未知").length;
        if((writes||unknown)&&!window.confirm("确定允许此流程使用所选的 "+chosen.length+" 个工具？可能写入 "+writes+" 项，权限未知 "+unknown+" 项。保存不会立即调用工具。"))return;
      }
      const item = await saveBrowserTool(owner, draft, key.trim(), preview.filter(tool => selected.includes(tool.externalName)),source?.version,proof);
      if(savedDraft?.url===draft.url){setSavedDraft(undefined);try{localStorage.removeItem(draftKey)}catch{/* storage disabled */}}
      if(source && source.version!==item.version && definition && onReplaceTools) {
        const nextPlan=replacementPlan(definition,source,item);
        if(nextPlan.changes.length || nextPlan.missing.length)setUpgrade({previous:source,next:item});
      }
      setItems(await browserToolConnections(owner));
      setDraft(null); setProof(undefined); setKey(""); setPreview([]); setFeedbackItem(connectionVersion(item));
      if (item.kind === "mcp") setMarketTab("connected");
      setStatus(draft.kind === "mcp" ? `已保存「${item.title}」，工作流可选择 ${item.tools.length} 个工具。` : `已保存「${item.title}」。`);
      onChanged();
      const first = item.tools.find(t=>guided?.operation && t.ref.endsWith(":"+guided.operation)) ?? item.tools[0];
      if (!source) onCreated?.(item.id, item.version, { name: item.title, type: item.kind === "mcp" ? "mcp" : "http", toolRef: first.ref });
    } catch (cause) { setError(failure(cause, draft)); }
    finally { setBusy(false); }
  }

  async function remove(item:BrowserToolConnection) {
    setBusy(true);
    try {
      await deleteBrowserTool(owner,item,definition);
      setItems(await browserToolConnections(owner));
      setFeedbackItem(undefined);setError(undefined);setUpgrade(undefined);
      setStatus("已从本机删除「"+item.title+"」版本 "+item.version+"。");
      onChanged();
    } finally {setBusy(false)}
  }

  const connections = items.filter(item => item.kind === kind);
  const showConnections = !guided && (!showCatalog || marketTab === "connected");
  const activeConnection = draft ?? connections.find(item => connectionVersion(item) === feedbackItem);

  function actOnFailure(action: NonNullable<FailureFeedback["action"]>) {
    if (!activeConnection) return;
    if (action === "hoppscotch" && activeConnection.kind === "mcp") {
      if (draft) void discover(true);
      else {
        open(activeConnection);
        setError(error);
      }
      return;
    }
    if (action === "hoppscotch" || action === "oauth") {
      setKey("");
      const values = action === "hoppscotch"
        ? { transport: "hoppscotch" as const, auth: "none" as const }
        : { transport: "direct" as const, auth: "oauth" as const };
      if (draft) patch(values);
      else open({ ...activeConnection, ...values });
    } else {
      if (!draft) open(activeConnection);
      requestAnimationFrame(() => credentialField.current?.focus());
    }
  }

  const action = error?.action;
  const actionLabel = action === "hoppscotch" ? "用 Hoppscotch 试连" : action === "oauth" ? "选择登录授权" : "填写密钥或令牌";
  const showAction = activeConnection && action && !offeringMcpExtension && !(action==="hoppscotch"&&draft?.auth!=="none")
    && !(reconnecting && action === "hoppscotch") && !(draft?.auth === "oauth" && action === "oauth");
  const feedback = error ? <div className="wf-resource-feedback is-error ef-browser-tool-feedback">
    <div role="alert">{error.message}</div>
    {showAction && <div className="ef-browser-tools-actions"><button type="button" disabled={busy} onClick={() => actOnFailure(action)}>{actionLabel}</button></div>}
  </div>
    : status ? <p role="status" className="wf-resource-feedback ef-browser-tool-feedback">{status}</p> : null;

  return <section className="ef-browser-tools" aria-label={kind === "mcp" ? "浏览器 MCP 连接" : "浏览器 HTTP 连接"}>
    {!guided&&<div className="wf-resource-center-toolbar">
      <div><h3>{kind === "mcp" ? "MCP 连接" : "HTTP 接口"}</h3><p>{kind === "mcp" ? "先验证一个工具，再选择工作流可使用的工具。" : "添加接口后，在工作流的工具节点中选择。"}</p></div>
      <button type="button" disabled={busy || !owner || !!draft} className="primary wf-browser-resource-action" onClick={() => open(blank(kind))}><Plus size={15} aria-hidden="true"/>添加连接</button>
    </div>}
    {showCatalog ? <div className="wf-resource-tabs" role="tablist" aria-label="MCP 视图">
      {([["market", "服务市场"], ["connected", "我的连接"]] as const).map(([id, name]) =>
        <button key={id} {...workflowTab(marketTab === id)} disabled={busy || !!draft} onClick={() => { setMarketTab(id); setDetails(undefined); }}>{name}</button>
      )}
    </div> : null}
    {showConnections&&!draft&&savedDraft&&<div className="ef-browser-tools-actions"><span>{savedDraft.title} · 待配置</span><button type="button" onClick={()=>open(savedDraft)}>继续配置</button><button type="button" onClick={()=>{localStorage.removeItem(draftKey);setSavedDraft(undefined)}}>删除草稿</button></div>}
    {draft ? <form className="ef-browser-tool-form" aria-label={kind === "mcp" ? "配置 MCP 连接" : "配置 HTTP 接口"} onSubmit={event => { event.preventDefault(); void discover(); }}>
      {!guided && <div><h3>{reconnecting?"在本机配置":source?"编辑连接":"添加连接"}</h3>
        {source && !reconnecting && <p>修改连接设置会保留使用中的旧版本。保存后可选择是否切换当前工作流。</p>}</div>}
      <label>连接名称<input ref={firstField} required disabled={busy || Boolean(reconnecting)} value={draft.title} onChange={event => patch({ title: event.target.value })}/></label>
      <label>{reconnecting?.requiresLocalUrl ? "本机完整地址" : "接口地址"}<input inputMode="url" required disabled={busy || Boolean(reconnecting && !reconnecting.requiresLocalUrl)} value={draft.url} onChange={event => {
        patch({ url: event.target.value, ...(draft.kind === "mcp" && auto && !reconnecting ? { transport: "direct" } : {}) });
      }}/></label>
      <label>连接方式<select disabled={busy || Boolean(reconnecting)} value={auto&&draft.kind==="mcp"?"auto":draft.transport} onChange={event => {
        const choice=event.target.value;
        setAuto(choice==="auto");
        const transport=choice==="hoppscotch"?"hoppscotch":"direct";
        patch({transport,...(transport==="hoppscotch"?{auth:draft.kind==="mcp"&&draft.auth==="bearer"?"bearer":"none",headerName:undefined,clientId:undefined,scopes:undefined}:{})});
      }}>
        {draft.kind==="mcp"&&<option value="auto">自动选择（优先网页直连）</option>}
        <option value="direct">网页直连</option>
        <option value="hoppscotch">{draft.kind==="mcp"?"通过 Hoppscotch 扩展":"通过 Hoppscotch（公开接口）"}</option>
      </select></label>
      {draft.kind === "http" ? <label>请求方法<select disabled={busy || Boolean(reconnecting)} value={draft.method} onChange={event => patch({ method: event.target.value as BrowserToolDraft["method"] })}>
        {["GET", "POST", "PUT", "PATCH", "DELETE"].map(method => <option key={method}>{method}</option>)}
      </select></label> : null}
      {(!choosingExtension||draft.kind==="mcp") ? <label>认证方式<select disabled={busy || Boolean(reconnecting)} value={draft.auth} onChange={event => { setKey(""); patch({ auth: event.target.value as BrowserToolDraft["auth"] }); }}>
        <option value="none">无需鉴权</option><option value="bearer">Bearer Token</option><option value="header" disabled={choosingExtension}>自定义密钥头{choosingExtension?"（扩展无法禁止重定向）":""}</option>
        {draft.kind === "mcp" && !choosingExtension ? <option value="oauth">服务商登录授权</option> : null}
      </select></label> : null}
      {draft.auth === "header" ? <label>密钥头名称<input required disabled={busy || Boolean(reconnecting)} value={draft.headerName ?? ""} onChange={event => patch({ headerName: event.target.value })}/></label> : null}
      {draft.auth === "header" || draft.auth === "bearer" ? <label>{draft.auth==="bearer"?"Bearer Token（仅本次会话）":"本次会话凭据"}<input ref={credentialField} type="password" disabled={busy} autoComplete="off" value={key} onChange={event => { setProof(undefined);setStatus("");setError(undefined);setKey(event.target.value); setPreview([]); setSelected([]); }}/></label> : null}
      {draft.auth === "oauth" ? <details className="wf-mcp-advanced"><summary>高级设置 · 客户端 ID（可选）</summary><label>服务商客户端 ID<input disabled={busy || Boolean(reconnecting)} autoComplete="off" value={draft.clientId ?? ""} onChange={event => patch({ clientId: event.target.value })}/></label></details> : null}
      {preview.length>0&&draft.kind==="mcp"&&!proof&&<McpTrial tools={preview} draft={draft} busy={busy} lock={setBusy} verify={verify}/>}
      {preview.length>0&&draft.kind==="mcp"&&proof&&<McpPermissions tools={preview} selected={selected} change={setSelected} busy={busy} locked={!!reconnecting} operation={guided?.operation}/>}
      {feedback}
      {showExtensionHelp && <div className="ef-browser-tool-assist">
        {extension === "missing" && <>
          <p>未检测到 Hoppscotch。安装官方扩展后，将当前网站加入扩展的来源列表并刷新。</p>
          <a target="_blank" rel="noreferrer" href={edge ? hoppscotchStoreLinks.edge : hoppscotchStoreLinks.chrome}>安装 Hoppscotch</a>
        </>}
        {extension === "origin" && <p>Hoppscotch 已安装。请在扩展的来源列表添加当前网站，然后刷新重试。</p>}
        {extension === "ready" && choosingExtension && <p>已检测到可用的 Hoppscotch 扩展。{draft.kind==="mcp"?"扩展无法保证禁止重定向，自定义密钥头与登录授权请使用网页直连。":""}</p>}
        {extension !== "ready" && <div><code>{location.origin}</code> <button type="button" onClick={() => void navigator.clipboard.writeText(location.origin).then(() => setStatus("网站来源已复制。")).catch(() => setStatus("可选中并复制上方网站地址。"))}>复制网站</button></div>}
        {extension === "ready" && offeringMcpExtension && <div className="ef-browser-tools-actions">
          <button type="button" disabled={busy} onClick={() => void discover(true)}>用 Hoppscotch 试连</button>
        </div>}
      </div>}
      <div className="ef-browser-tools-actions wf-tool-save">
        <button disabled={busy} type="submit" className={preview.length?"":"primary"}>{busy ? "正在连接…" : draft.auth === "oauth" ? "登录并读取工具" : draft.kind === "mcp" ? preview.length?"重新连接":"连接" : "检查配置"}</button>
        <button className={selected.length&&(kind!=="mcp"||proof)?"primary":""} disabled={!selected.length || busy || (kind==="mcp"&&!proof)} type="button" onClick={() => void save()}>{reconnecting ? "保存本机配置" : kind==="mcp"?"保存并使用":"保存连接"}</button>
        {!guided&&!source&&kind==="mcp"&&!proof&&<button disabled={busy||!draft.title||!draft.url} type="button" onClick={keepDraft}>暂存草稿</button>}
        {!guided&&<button disabled={busy} type="button" onClick={() => { setDraft(null); setProof(undefined); setReconnecting(undefined); setKey(""); setError(undefined); setStatus("");setFeedbackItem(undefined); }}>关闭配置</button>}
      </div>
    </form> : null}
    {loadingConnections ? <p role="status" className="wf-resource-loading">正在读取此浏览器的连接…</p> : null}
    {connectionLoadError ? <p role="alert" className="wf-resource-feedback is-error">无法读取此浏览器的连接，请刷新后重试。</p> : null}
    {showConnections && !loadingConnections && !connectionLoadError && !draft && !connections.length ? <div className="wf-resource-center-empty">
      <span aria-hidden="true"><Plug size={17}/></span>
      <p>{kind === "mcp" ? "还没有已保存的 MCP 连接" : "还没有 API 连接"}</p>
      <p>{kind === "mcp" ? "添加服务地址，或从下方推荐服务开始。" : "点击「添加连接」填写接口地址。保存后可以测试连接。"}</p>
    </div> : null}
    {showConnections && !draft && !feedbackItem && feedback}
    {showConnections && !draft && connections.map(item => <BrowserConnectionRow key={connectionVersion(item)} item={item}
      owner={owner} definition={definition} disabled={busy} test={()=>openSynced(item)}
      testing={busy && feedbackItem===connectionVersion(item)}
      edit={()=>open(item)} copy={()=>open(item,true)} reconnect={()=>openSynced(item)} remove={()=>remove(item)}>
      {feedbackItem===connectionVersion(item) && feedback}
      {upgrade && connectionVersion(upgrade.next)===connectionVersion(item) && plan && <div className="ef-connection-detail">
        {plan.missing.length ? <p role="alert">新版本缺少 {plan.missing.join("、")}。原流程仍使用旧版本。</p> :
          !!plan.changes.length && <><p>以下节点仍使用旧版本。切换后会保留参数，请核对发送地址和授权范围。</p>
          <strong>{plan.changes.map(c=>c.reason).join("、")}</strong>
          <div className="ef-browser-tools-actions"><button type="button" onClick={()=>setUpgrade(undefined)}>保留旧版</button>
          {onReplaceTools && <button type="button" className="primary" onClick={()=>{
            onReplaceTools(plan.changes); setUpgrade(undefined);setStatus("已切换当前工作流，请核对参数后保存。");
          }}>仅切换当前工作流</button>}</div></>}
      </div>}
    </BrowserConnectionRow>)}
    {showCatalog && !draft && marketTab === "market" ? <section aria-label="MCP 市场" className="ef-browser-tool-catalog">
      <div className="wf-catalog-filters" onChange={()=>setDetails(undefined)}>
        <div className="wf-catalog-search"><Search size={17} aria-hidden/><input type="search" aria-label="搜索 MCP 市场" placeholder="搜索服务名称、用途或地址" value={search} onChange={event=>{setSearch(event.target.value);setPage(1)}}/></div>
        <select aria-label="MCP 服务分类" value={category} onChange={event=>{setCategory(event.target.value);setPage(1)}}>
          <option value="">全部分类</option><option value="recommended">推荐服务</option>
          {market?.categories.map(item=><option key={item.key} value={item.key}>{item.label}（{item.count}）</option>)}
        </select>
        <select aria-label="授权要求" value={authFilter} onChange={event=>{setAuthFilter(event.target.value);setPage(1);setCategory("")}}>
          <option value="">全部授权方式</option><option value="none">无需凭据</option><option value="oauth">登录授权</option><option value="key">密钥或令牌</option><option value="unknown">待确认</option>
        </select>
      </div>
      {marketLoading ? <p role="status">正在读取目录…</p> : null}
      {marketError ? <div className="wf-resource-conflict" role="alert"><p>目录暂时无法读取，仍可自定义添加连接。</p><button type="button" onClick={() => setMarketRetry(value => value + 1)}>重试</button></div> : null}
      {!marketLoading && !marketError && market ? <>
        <p role="status">共 {market.total.toLocaleString()} 个服务{!category&&!search&&!authFilter?" · 优先显示推荐服务":""}</p>
        {!market.items.length && <p>没有匹配的 MCP 服务。<button type="button" onClick={()=>{setAuthFilter("");setCategory("");setSearch("");setPage(1)}}>清除筛选</button></p>}
        {details ? <article className="wf-resource-card" aria-label="MCP 服务详情">
          <header><strong>{details.title}</strong><span className="wf-resource-badge">{details.categoryLabel}</span><span className="wf-resource-badge">{details.transport}</span></header>
          <p>{details.description}</p><p>{details.url}</p>
          {details.transport === "sse" ? <p>此旧版 SSE 地址暂不支持，需服务商提供 Streamable HTTP 地址。</p> : null}
          <div className="ef-browser-tools-actions">
            <button type="button" onClick={() => setDetails(undefined)}>关闭详情</button>
            <button type="button" className="primary" disabled={busy || details.transport === "sse"} onClick={() => openMarket(details)}>配置连接</button>
          </div>
        </article> : null}
        <div className="ef-browser-tool-market">{market.items.map(item => {
          const connected=connections.find(c=>c.url===item.url&&!c.requiresLocalUrl);
          const Icon=/天气|气象/.test(item.title)?CloudSun:/文档|文件/.test(item.title)?FileText:/搜索|地图|旅行/.test(item.title)?Globe:/图书|教育|学习|博物/.test(item.title)?Library:/数据|查询/.test(item.title)?Database:Blocks;
          return <article className="wf-service" key={item.id}>
           <header><span><Icon size={19} aria-hidden/></span><strong>{item.title}</strong></header>
           <p>{item.description||item.categoryLabel}</p>
           <footer><small data-connected={!!connected&&mcpStatus(owner,connected).state==="可用"}>{connected?mcpStatus(owner,connected).state:item.transport==="sse"?"旧版 SSE":item.authHint==="none"?"无需凭据":item.authHint==="oauth"?"登录授权":item.authHint==="unknown"?"连接时确认":"需要密钥"}</small>
            <button type="button" onClick={()=>{setDetails(item);requestAnimationFrame(()=>document.querySelector('[aria-label="MCP 服务详情"]')?.scrollIntoView({block:"start"}))}} aria-label={`查看${item.title}详情`}>详情</button>
            {connected?<button type="button" onClick={()=>{setMarketTab("connected");if(mcpStatus(owner,connected).state==="可用")open(connected);else openSynced(connected)}}>管理</button>:item.transport!=="sse"&&<button type="button" disabled={busy} onClick={()=>openMarket(item)} aria-label={`连接${item.title}`}>连接 <ArrowRight size={14}/></button>}</footer>
          </article>})}</div>
        {market.total > market.limit ? <div className="ef-browser-tools-actions" aria-label="市场分页">
          <button type="button" disabled={page <= 1} onClick={() => { setPage(page - 1); setDetails(undefined); }}>上一页</button>
          <span>第 {market.page} / {Math.ceil(market.total / market.limit)} 页</span>
          <button type="button" disabled={!market.hasMore} onClick={() => { setPage(page + 1); setDetails(undefined); }}>下一页</button>
        </div> : null}
      </> : null}
    </section> : null}
  </section>;
}
