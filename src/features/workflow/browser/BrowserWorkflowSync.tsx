import { WorkflowDialog } from "../editor/v2/WorkflowDialog";
import { useEffect, useState } from "react";
import { apiRequest } from "@/shared/api/apiClient";
import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import type { WorkflowDocumentV2 } from "../domain/v2/types";

type SyncedDocument = { workflow_id: string; version: number; document: WorkflowDocumentV2 };
type SyncPreference = { enabled: boolean; version: number };
const empty: SyncPreference = { enabled: false, version: 0 };
const endpoint = "/api/workflows?resource=browser-drafts";

export function BrowserWorkflowSync({ accountId, document, onRestore, onFlush }: {
  accountId: string; document: WorkflowDocumentV2; onRestore(doc: WorkflowDocumentV2): Promise<void>; onFlush(): Promise<WorkflowDocumentV2>;
}) {
  const id = document.definition.workflowId;
  const storageKey = `workflow-sync:${id}`;
  const [preference, setPreference] = useState(empty);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void readAccountData<SyncPreference>(accountId, storageKey).then(saved => {
      if (active) setPreference(saved ?? empty);
    }).catch(() => { if (active) setError("无法读取同步设置。"); });
    return () => { active = false; };
  }, [accountId, storageKey]);

  async function setEnabled(enabled: boolean) {
    const result = await updateAccountData<SyncPreference>(accountId, storageKey, previous => ({ ...(previous ?? empty), enabled }));
    setPreference(result);
    setStatus(enabled ? "已开启，可选择上传定义或读取云端版本。" : "已停止同步。");
  }

  async function synchronize(action: "upload" | "restore") {
    if (!preference.enabled || busy) return;
    setBusy(true);
    setStatus("");
    setError("");
    try {
      if (action === "restore") {
        const { items } = await apiRequest<{ items: SyncedDocument[] }>(endpoint);
        const entry = items.find(item => item.workflow_id === id);
        if (!entry) { setStatus("云端尚未保存此工作流。"); return; }
        await onRestore(entry.document);
        setPreference(await updateAccountData<SyncPreference>(accountId, storageKey, previous => ({ ...(previous ?? empty), version: entry.version })));
        window.location.reload();
      } else {
        const current = await onFlush();
        const { version } = await apiRequest<{ version: number }>(endpoint, { method: "PUT", body: JSON.stringify({ document: current, version: preference.version }) });
        setPreference(await updateAccountData<SyncPreference>(accountId, storageKey, previous => ({ ...(previous ?? empty), version })));
        setStatus("工作流定义与布局已同步。");
      }
    } catch {
      setError("同步未完成。请检查网络，或先读取较新的云端版本。");
    } finally { setBusy(false); }
  }

  return <div className="wf-browser-sync">
    <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      数据同步{preference.enabled ? " · 已开启" : ""}
    </button>
    {open ? <WorkflowDialog title="工作流数据同步" className="wf-browser-sync-dialog" error={error} onClose={() => setOpen(false)}>
      <p>同步工作流定义和布局。运行记录与模型凭据保留在当前设备。</p>
      <div className="wf-browser-sync-actions">
        <button type="button" disabled={busy} onClick={() => void setEnabled(!preference.enabled).catch(() => setError("同步设置未保存。"))}>{preference.enabled ? "关闭同步" : "开启同步"}</button>
        {preference.enabled ? <>
          <button type="button" disabled={busy} onClick={() => void synchronize("upload")}>上传此版本</button>
          <button type="button" disabled={busy} onClick={() => void synchronize("restore")}>读取云端版本</button>
        </> : null}
      </div>
      {status ? <p role="status">{status}</p> : null}
    </WorkflowDialog> : null}
  </div>;
}
