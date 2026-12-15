import { useEffect, useState } from "react";
import { updateAccountData } from "@/shared/browser/accountStore";
import type { WorkflowDocumentV2 } from "../domain/v2/types";
import type { BrowserSyncedDocument } from "../domain/v2/browserDraftDependencies";
import { WorkflowDialog } from "../editor/v2/WorkflowDialog";
import type { BrowserWorkflowApi } from "./BrowserWorkflowApi";
import type { SyncConflict, SyncPreference } from "./browserDraftSync";

export function CloudVersionChoice({ api, conflict, onDone, onClose }: {
  api: BrowserWorkflowApi; conflict: SyncConflict; onDone(useCloud: boolean): void; onClose(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function choose(useCloud: boolean) {
    setBusy(true);
    try {
      await api.resolveCloudConflict(conflict, useCloud);
      onDone(useCloud);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "未能确认版本，请重新读取。");
      setBusy(false);
    }
  }
  const describe = ({ definition }: WorkflowDocumentV2) => `${definition.name} · v${definition.revision} · ${definition.nodes.length} 个节点`;
  return <WorkflowDialog title="选择工作流版本" className="wf-browser-sync-dialog" error={error} onClose={() => { if (!busy) onClose(); }}>
    <p>本机和云端的工作流不同，请选择要继续使用的版本。</p>
    <p>本机　{describe(conflict.local)}</p>
    <p>云端　{describe(conflict.remote.document)}</p>
    <p>保留本机不会上传。使用云端版本前会自动备份，可在右上角「更多工作流操作 → 数据同步」中恢复。</p>
    <div className="wf-browser-sync-actions">
      <button disabled={busy} onClick={() => void choose(false)}>保留本机版本</button>
      <button disabled={busy} onClick={() => void choose(true)}>使用云端版本覆盖本机</button>
    </div>
  </WorkflowDialog>;
}

export function BrowserWorkflowSync({ api, accountId, document, dirty, onFlush }: {
  api: BrowserWorkflowApi; accountId: string; document: WorkflowDocumentV2; dirty: boolean; onFlush(): Promise<BrowserSyncedDocument>;
}) {
  const id = document.definition.workflowId;
  const [preference, setPreference] = useState<Awaited<ReturnType<BrowserWorkflowApi["syncSettings"]>>>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [choice, setChoice] = useState<SyncConflict>();
  useEffect(() => {
    let active = true;
    void api.syncSettings(id).then(saved => {
      if (active) setPreference(saved);
    }).catch(() => { if (active) setError("无法读取同步设置。"); });
    return () => { active = false; };
  }, [api, accountId, id, open]);

  async function synchronize(action: "toggle" | "upload" | "restore" | "backup") {
    if (!preference || busy) return;
    setBusy(true);
    setStatus("");
    setError("");
    try {
      if (action === "toggle") {
        const enabled = !preference.enabled;
        await updateAccountData<SyncPreference>(accountId, `workflow-sync:${id}`, () => ({ version: preference.version, enabled, paused: !enabled }));
        setStatus(enabled ? "已开启，可上传或读取工作流及其依赖。" : "已暂停自动更新和上传。");
      } else if (action === "upload") {
        const current = await onFlush();
        await api.uploadCloudDocument(current, preference.version, accountId);
        const bundle = current.dependencies;
        const publicCount = bundle?.version === 2 ? bundle.connections.length
          : (bundle?.publicConnections.length ?? 0) + (bundle?.publicMcpConnections?.length ?? 0);
        setStatus(`已同步工作流、${bundle?.workflows.length ?? 0} 个固定子流程和 ${publicCount} 条连接配置。`);
      } else {
        if (dirty) throw new Error("请先保存本机修改并处理未提交的运行输入。");
        const saved = await api.get(id);
        if (saved.definition.revision !== document.definition.revision || saved.editor.editorRevision !== document.editor.editorRevision) {
          throw new Error("本机版本已变化，请重新打开。");
        }
        if (action === "backup") {
          await api.restoreSyncBackup(saved);
          window.location.reload();
          return;
        }
        const result = await api.checkCloudDocuments("inspect", id);
        if (result.conflicts.length) setChoice(result.conflicts[0]);
        else setStatus(result.count ? "已保留当前版本，未覆盖本机。" : "云端尚未保存此工作流。");
      }
      setPreference(await api.syncSettings(id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "同步未完成。请检查网络，或先读取较新的云端版本。");
    } finally { setBusy(false); }
  }

  return <div className="wf-browser-sync">
    <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      数据同步{preference?.enabled ? " · 已开启" : ""}
    </button>
    {open && !choice ? <WorkflowDialog title="工作流数据同步" className="wf-browser-sync-dialog" error={error} onClose={() => { if (!busy) setOpen(false); }}>
      <p>{preference?.paused ? "自动更新已暂停。" : "打开作品列表或画布时，已读取的工作流会自动检查云端更新。"}本机修改仅在点击「上传此版本」后上传。密钥、私有连接和运行记录留在本机。</p>
      <div className="wf-browser-sync-actions">
        <button type="button" disabled={busy || !preference} onClick={() => void synchronize("toggle")}>{preference?.enabled ? "关闭同步" : "开启同步"}</button>
        {preference?.enabled && <button type="button" disabled={busy} onClick={() => void synchronize("upload")}>上传此版本</button>}
        <button type="button" disabled={busy || !preference} onClick={() => void synchronize("restore")}>读取云端版本</button>
        {preference?.hasBackup && <button type="button" disabled={busy} onClick={() => void synchronize("backup")}>恢复上次本机备份</button>}
      </div>
      {status ? <p role="status">{status}</p> : null}
    </WorkflowDialog> : null}
    {choice && <CloudVersionChoice api={api} conflict={choice} onClose={() => setChoice(undefined)} onDone={useCloud => {
      if (useCloud) window.location.reload();
      else { setChoice(undefined); setStatus("已保留本机版本，未上传。"); void api.syncSettings(id).then(setPreference); }
    }}/>}
  </div>;
}
