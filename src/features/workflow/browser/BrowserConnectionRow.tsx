import {HttpBadge,HttpTrial} from "./HttpTrial";
import {mcpStatus} from "./mcpVerification";
import { useState, type ReactNode } from "react";
import { Cable, ChevronDown, Globe, Trash2 } from "lucide-react";
import type { ConnectionUpdate } from "../domain/v2/connectionReferences";
import type { WorkflowDefinitionV2 } from "../domain/v2/types";
import { workflowResourceReferences } from "../domain/v2/resourceReferences";
import type { BrowserToolConnection } from "./browserToolTypes";
import { browserToolUsage } from "./browserTools";

export function replacementPlan(definition: WorkflowDefinitionV2, source: BrowserToolConnection, next: BrowserToolConnection) {
  const prefix = "browser:" + source.id + ":" + source.version + ":";
  const changes: ConnectionUpdate[] = [];
  const missing = new Set<string>();
  for (const resource of workflowResourceReferences(definition)) {
    if (resource.kind !== "api" || !resource.ref.startsWith(prefix)) continue;
    const name = resource.ref.slice(prefix.length);
    const tool = next.tools.find(t => t.ref === "browser:" + next.id + ":" + next.version + ":" + name);
    if (!tool) { missing.add(name); continue; }
    for (const usage of resource.usages) {
      if (!usage.field) continue;
      changes.push({...usage, field:usage.field, kind:"tool", oldRef:resource.ref, newRef:tool.ref,
        connectionRef: next.id, version:next.version, contractDigest:tool.contractDigest, requiresConfirmation:true, reason:usage.label});
    }
  }
  return {changes, missing:[...missing]};
}

type Props = {
  item: BrowserToolConnection;
  owner: string;
  definition?: WorkflowDefinitionV2;
  disabled: boolean;
  testing: boolean;
  test: () => void;
  edit: () => void;
  copy: () => void;
  remove: () => Promise<void>;
  reconnect: () => void;
  children?: ReactNode;
};

export function BrowserConnectionRow({item, owner, definition, disabled, testing, test, edit, copy, remove, reconnect, children}: Props) {
  const [showTest,setShowTest] = useState(false);
  const [uses, setUses] = useState<string[]>();
  const [loading, setLoading] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [issue, setIssue] = useState("");
  async function expand() {
    setConfirm(false);
    setShowTest(false);
    setIssue("");
    if (uses) { setUses(undefined); return; }
    setLoading(true);
    try { setUses(await browserToolUsage(owner, item, definition)); }
    catch { setIssue("无法读取使用情况，请重试。"); }
    finally { setLoading(false); }
  }
  const isMcp = item.kind === "mcp";
  const check=isMcp?mcpStatus(owner,item):undefined;
  return <article className="wf-resource-center-row wf-browser-connection" aria-label={item.title+" · 版本 "+item.version}>
    <span className="wf-resource-center-icon" aria-hidden="true">{isMcp?<Cable size={18}/>:<Globe size={18}/>}</span>
    <div className="wf-resource-center-copy">
      <div className="wf-resource-center-title"><strong>{item.title}</strong>{!isMcp&&<HttpBadge owner={owner} item={item}/>}{check&&<span className="wf-mcp-state" data-ready={check.state==="可用"}>{check.state}</span>}</div>
      <div className="wf-resource-center-sub">{isMcp?item.tools.length+" 个工具":item.method} · {item.transport==="direct"?"网页直连":"Hoppscotch"} · {item.synced?"随工作流同步":"本机"} · 版本 {item.version}</div>
    </div>
    <div className="wf-resource-center-actions">
      {!isMcp && item.synced && (item.auth!=="none" || item.requiresLocalUrl) && <button type="button" disabled={disabled} onClick={reconnect}>在本机配置</button>}
      <button type="button" disabled={disabled} onClick={()=>{
        if(isMcp){test();return}
        setUses(undefined);setIssue("");setShowTest(!showTest);
      }}>{testing?"测试中…":isMcp?check?.state==="不可用"||item.auth!=="none"&&check?.state==="待配置"?"重新认证":"验证工具":showTest?"收起测试":"测试"}</button>
      <button type="button" disabled={disabled} onClick={edit}>编辑</button>
      <button type="button" disabled={disabled} onClick={copy}>复制</button>
      <button type="button" disabled={disabled||loading} aria-expanded={!!uses} onClick={()=>void expand()}>更多 <ChevronDown size={14} aria-hidden="true"/></button>
    </div>
    {isMcp&&<details className="wf-browser-connection-detail"><summary>已选择工具（{item.tools.length}）</summary>
      <ul>{item.tools.map(t=><li key={t.ref}>{t.name} · {check?.denied.includes(t.ref.split(":").slice(3).join(":"))?"权限不足":check?.tested.includes(t.ref.split(":").slice(3).join(":"))?"已验证":"未单独验证"} · {t.declaredReadOnly&&!t.declaredDestructive?"声明只读":"可能写入或权限未知"}</li>)}</ul>
      <button type="button" disabled={disabled} onClick={edit}>管理工具范围</button>
    </details>}
    {showTest && <HttpTrial owner={owner} item={item} definition={definition}/>}
    {uses && <div className="wf-browser-connection-detail">
      <strong>使用此版本的工作流</strong>
      {uses.length ? <><ul>{uses.map(use=><li key={use}>{use}</li>)}</ul><p>请先在以上流程中更换连接并保存，或结束正在使用它的运行。</p></> :
        <p>{confirm?"确认从本机删除「"+item.title+"」版本 "+item.version+" 和本机授权？此操作无法撤销。":"本机没有正在使用此版本的工作流或运行。"}</p>}
      {item.synced && <small>删除仅影响本机。重新载入引用它的云端作品时，会再次同步连接。</small>}
      <div className="ef-browser-tools-actions">
        {confirm && <button type="button" disabled={disabled} onClick={()=>setConfirm(false)}>取消</button>}
        <button type="button" className="wf-browser-connection-remove" disabled={disabled||!!uses.length}
          onClick={()=>{if(!confirm){setConfirm(true);return}
            void remove().catch(e=>{setConfirm(false);setIssue(e instanceof Error ? e.message : "未能删除连接。")})}}>
          <Trash2 size={14} aria-hidden="true"/>{confirm?"确认删除":"删除连接"}
        </button>
      </div>
    </div>}
    {issue && <p role="alert" className="wf-resource-feedback is-error">{issue}</p>}
    {children}
  </article>;
}
