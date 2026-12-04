import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/features/auth/AuthContext";
import type { McpMarketItem } from "../domain/v2/types";
import type { ResourceCreated } from "../resources/resourceTypes";
import { workflowApiV2 } from "../application/v2/useWorkflowV2Controller";
import { authorizeBrowserTool } from "./browserToolOAuth";
import { browserToolConnections, existingToolCredential, inspectBrowserTool, runBrowserTool, saveBrowserTool, type DiscoveredBrowserTool } from "./browserTools";
import { hoppscotchStatus, hoppscotchStoreLinks } from "./browserWorkflowTransport";
import type { BrowserToolConnection, BrowserToolDraft } from "./browserToolTypes";
import "./browserToolResources.css";

type Props = {
  kind: BrowserToolDraft["kind"];
  create?: boolean;
  onCreated?: ResourceCreated;
  onChanged(): void;
};

const blank = (kind: BrowserToolDraft["kind"]): BrowserToolDraft => ({
  title: "", url: "", kind, transport: "direct", method: "GET", auth: "none",
});

function failure(error: unknown) {
  return error instanceof Error && /^[\s\S]{1,240}$/.test(error.message) && /[\u4e00-\u9fff]/.test(error.message)
    ? error.message : "连接未能完成，请检查地址、权限和网络。";
}

export function BrowserToolResources({ kind, create, onCreated, onChanged }: Props) {
  const { session } = useAuth();
  const owner = session?.userId ?? "";
  const [items, setItems] = useState<BrowserToolConnection[]>([]);
  const [market, setMarket] = useState<McpMarketItem[]>([]);
  const [marketError, setMarketError] = useState(false);
  const [draft, setDraft] = useState<BrowserToolDraft | null>(() => create ? blank(kind) : null);
  const [key, setKey] = useState("");
  const [preview, setPreview] = useState<DiscoveredBrowserTool[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [extension, setExtension] = useState(hoppscotchStatus);
  const firstField = useRef<HTMLInputElement>(null);
  const showCatalog = kind === "mcp";
  const edge = /Edg\//.test(navigator.userAgent);

  useEffect(() => {
    let active = true;
    if (owner) void browserToolConnections(owner).then(value => { if (active) setItems(value); });
    return () => { active = false; };
  }, [owner]);

  useEffect(() => {
    if (!showCatalog) return;
    let active = true;
    void workflowApiV2.mcpMarket({ category: "recommended" }).then(value => {
      if (active) setMarket(value.items);
    }).catch(() => { if (active) setMarketError(true); });
    return () => { active = false; };
  }, [showCatalog]);

  const choosingExtension = draft?.transport === "hoppscotch";
  useEffect(() => {
    if (!choosingExtension) return;
    setExtension(hoppscotchStatus());
    const timer = window.setInterval(() => setExtension(hoppscotchStatus()), 900);
    return () => window.clearInterval(timer);
  }, [choosingExtension]);

  const draftOpen = Boolean(draft);
  useEffect(() => { if (draftOpen) firstField.current?.focus(); }, [draftOpen]);

  function open(value: BrowserToolDraft) {
    setDraft(value); setKey(""); setPreview([]); setSelected([]); setStatus(""); setError("");
  }

  function patch(value: Partial<BrowserToolDraft>) {
    setDraft(old => old ? { ...old, ...value } : old);
    setPreview([]); setSelected([]); setStatus(""); setError("");
  }

  function openMarket(item: McpMarketItem) {
    open({
      ...blank("mcp"), title: item.title, url: item.url,
      auth: item.authHint === "oauth" ? "oauth" : item.authHint === "api-key" ? "header" : item.authHint === "bearer" ? "bearer" : "none",
      scopes: item.oauthScopes,
    });
  }

  async function discover() {
    if (!draft || busy) return;
    setBusy(true); setStatus(""); setError("");
    try {
      let credential = key.trim() || existingToolCredential(owner, items.find(item => item.id === draft.id && item.url === draft.url && item.auth === draft.auth));
      if (draft.auth === "oauth") {
        credential = await authorizeBrowserTool(draft);
        setKey(credential);
      }
      const tools = await inspectBrowserTool(draft, credential);
      setPreview(tools);
      setSelected(tools.filter(tool => tool.readOnly).map(tool => tool.externalName));
      if (draft.kind === "http") setSelected(tools.map(tool => tool.externalName));
      setStatus(draft.kind === "mcp" ? `发现 ${tools.length} 个工具，请选择流程可使用的工具。` : "接口配置已检查，可保存后测试。");
    } catch (cause) {
      setError(failure(cause));
    } finally { setBusy(false); }
  }

  async function save() {
    if (!draft || !owner || !selected.length || busy) return;
    setBusy(true); setError("");
    try {
      const item = await saveBrowserTool(owner, draft, key.trim(), preview.filter(tool => selected.includes(tool.externalName)));
      setItems(await browserToolConnections(owner));
      setDraft(null); setKey(""); setPreview([]); setStatus(`已保存「${item.title}」。`);
      onChanged();
      const first = item.tools[0];
      onCreated?.(item.id, item.version, { name: item.title, type: item.kind === "mcp" ? "mcp" : "http", toolRef: first.ref });
    } catch (cause) { setError(failure(cause)); }
    finally { setBusy(false); }
  }

  async function check(item: BrowserToolConnection) {
    if (!owner || busy) return;
    setBusy(true); setError(""); setStatus("");
    try {
      if (item.kind === "http" && item.method === "GET") {
        const tool = item.tools[0];
        await runBrowserTool(owner, { ref: tool.ref, digest: tool.contractDigest, input: {} }, AbortSignal.timeout(25_000));
        setStatus(`「${item.title}」请求成功。`);
      } else if (item.kind === "mcp") {
        const tools = await inspectBrowserTool(item, existingToolCredential(owner, item));
        setStatus(`「${item.title}」连接成功，发现 ${tools.length} 个工具。`);
      } else setStatus("请在工作流添加该工具并填写参数后执行。");
    } catch (cause) { setError(failure(cause)); }
    finally { setBusy(false); }
  }

  return <section className="ef-browser-tools" aria-label={kind === "mcp" ? "浏览器 MCP 连接" : "浏览器 HTTP 连接"}>
    <div className="ef-browser-tools-heading"><h3>{kind === "mcp" ? "MCP 连接" : "HTTP 接口"}</h3>
      <button type="button" disabled={busy} className="primary" onClick={() => open(blank(kind))}>添加连接</button></div>
    {error ? <p role="alert" className="ef-browser-tool-error">{error}</p> : null}
    {status ? <p role="status">{status}</p> : null}
    {draft ? <form className="ef-browser-tool-form" onSubmit={event => { event.preventDefault(); void discover(); }}>
      <label>连接名称<input ref={firstField} required value={draft.title} onChange={event => patch({ title: event.target.value })}/></label>
      <label>接口地址<input type="url" required value={draft.url} onChange={event => patch({ url: event.target.value })}/></label>
      <label>连接方式<select value={draft.transport} onChange={event => {
        const transport = event.target.value as BrowserToolDraft["transport"];
        if (transport === "hoppscotch") setKey("");
        patch({ transport, ...(transport === "hoppscotch" ? { auth: "none" } : {}) });
      }}>
        <option value="direct">网页直连</option><option value="hoppscotch">通过 Hoppscotch（公开接口）</option>
      </select></label>
      {choosingExtension ? <div className="ef-browser-tool-assist">
        <div>{extension === "ready" ? "已检测到可用的 Hoppscotch 扩展。" : "安装后，在扩展的来源列表添加当前网站，刷新再测试。"}</div>
        <div>扩展会跟随服务端跳转。请仅发送公开或非敏感数据。</div>
        <div><code>{location.origin}</code> <button type="button" onClick={() => void navigator.clipboard.writeText(location.origin).then(() => setStatus("网站来源已复制。")).catch(() => setStatus("可选中并复制上方网站地址。"))}>复制网站</button></div>
        <a target="_blank" rel="noreferrer" href={edge ? hoppscotchStoreLinks.edge : hoppscotchStoreLinks.chrome}>安装 Hoppscotch</a>
      </div> : null}
      {draft.kind === "http" ? <label>请求方法<select value={draft.method} onChange={event => patch({ method: event.target.value as BrowserToolDraft["method"] })}>
        {["GET", "POST", "PUT", "PATCH", "DELETE"].map(method => <option key={method}>{method}</option>)}
      </select></label> : null}
      {!choosingExtension ? <label>认证方式<select value={draft.auth} onChange={event => { setKey(""); patch({ auth: event.target.value as BrowserToolDraft["auth"] }); }}>
        <option value="none">无需鉴权</option><option value="bearer">Bearer Token</option><option value="header">自定义密钥头</option>
        {draft.kind === "mcp" ? <option value="oauth">服务商登录授权</option> : null}
      </select></label> : null}
      {draft.auth === "header" ? <label>密钥头名称<input required value={draft.headerName ?? ""} onChange={event => patch({ headerName: event.target.value })}/></label> : null}
      {draft.auth === "header" || draft.auth === "bearer" ? <label>本次会话凭据<input type="password" autoComplete="off" value={key} onChange={event => { setKey(event.target.value); setPreview([]); setSelected([]); }}/></label> : null}
      {draft.auth === "oauth" ? <label>服务商客户端 ID（如已分配）<input autoComplete="off" value={draft.clientId ?? ""} onChange={event => patch({ clientId: event.target.value })}/></label> : null}
      {preview.length > 0 && draft.kind === "mcp" ? <fieldset><legend>允许此流程使用</legend>
        {preview.map(tool => <label key={tool.externalName} className="ef-browser-tool-choice">
          <input type="checkbox" checked={selected.includes(tool.externalName)} onChange={event => setSelected(old => event.target.checked ? [...old, tool.externalName] : old.filter(name => name !== tool.externalName))}/>
          <span>{tool.name}{tool.readOnly ? "" : " · 可能修改外部数据"}</span>
        </label>)}
      </fieldset> : null}
      <div className="ef-browser-tools-actions">
        <button disabled={busy} type="submit" className="primary">{busy ? "正在连接…" : draft.auth === "oauth" ? "登录并读取工具" : draft.kind === "mcp" ? "连接并读取工具" : "检查配置"}</button>
        <button disabled={!selected.length || busy} type="button" onClick={() => void save()}>保存连接</button>
        <button disabled={busy} type="button" onClick={() => { setDraft(null); setKey(""); setError(""); }}>关闭配置</button>
      </div>
    </form> : null}
    {items.filter(item => item.kind === kind).map(item => <article key={item.id} className="ef-browser-tool-row">
      <div><strong>{item.title}</strong><small>{item.transport === "direct" ? "网页直连" : "Hoppscotch"} · {item.tools.length} 个工具</small></div>
      <div className="ef-browser-tools-actions"><button type="button" disabled={busy} onClick={() => void check(item)}>测试</button>
        <button type="button" disabled={busy} onClick={() => open(item)}>配置</button>
      </div>
    </article>)}
    {showCatalog ? <section aria-label="推荐 MCP">
      <div className="ef-browser-tools-heading"><h3>推荐服务</h3><input aria-label="搜索推荐 MCP" placeholder="搜索服务" value={search} onChange={event => setSearch(event.target.value)}/></div>
      {marketError ? <p role="status">推荐目录暂时不可用。仍可通过地址添加连接。</p> : null}
      <div className="ef-browser-tool-market">{market.filter(item => (item.title + " " + item.name).toLowerCase().includes(search.trim().toLowerCase())).map(item =>
        <article className="ef-browser-tool-row" key={item.id}>
          <div><strong>{item.title}</strong><small>{item.authHint === "oauth" ? "需服务商授权" : "无需登录 · 连接时验证网页可用性"}</small></div>
          <button type="button" disabled={busy} onClick={() => openMarket(item)} aria-label={`连接${item.title}`}>配置</button>
        </article>)}</div>
    </section> : null}
  </section>;
}
