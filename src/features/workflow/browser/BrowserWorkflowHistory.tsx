import { useEffect, useState } from "react";
import { WorkflowDialog } from "../editor/v2/WorkflowDialog";
import { WorkflowApiV2, workflowErrorMessage } from "../repository/v2/WorkflowApiV2";
import type { WorkflowRunV2, WorkflowSummaryV2 } from "../domain/v2/types";

const cloudHistory = new WorkflowApiV2();
const statusLabels: Record<string, string> = {
  success: "已完成", failed: "失败", cancelled: "已取消", waiting: "曾等待回应",
  continued: "已继续", running: "曾运行", queued: "曾排队", expired: "已过期",
};

export function BrowserWorkflowHistory({ onClose }: { onClose: () => void }) {
  const [documents, setDocuments] = useState<WorkflowSummaryV2[]>([]);
  const [runs, setRuns] = useState<WorkflowRunV2[]>([]);
  const [selected, setSelected] = useState<WorkflowSummaryV2>();
  const [detail, setDetail] = useState<WorkflowRunV2>();
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const request = selected ? cloudHistory.history(selected.workflowId).then(result => {
      if (active) setRuns(result.items);
    }) : cloudHistory.listPage({ search: "", scope: "all", sort: "updated", page, pageSize: 15 }).then(result => {
      if (active) { setDocuments(result.items); setHasMore(page * result.pageSize < result.total); }
    });
    void request.catch(reason => { if (active) setError(workflowErrorMessage(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, selected]);

  return <WorkflowDialog title="旧版云端历史" onClose={onClose} error={error}>
    {selected ? <button type="button" onClick={() => { setDetail(undefined); setSelected(undefined); }}>返回云端工作流</button> : null}
    {loading ? <p role="status">正在读取…</p> : null}
    {!loading && !selected ? <>
      {!documents.length ? <p>当前账号没有旧版云端工作流。</p> : <ul>{documents.map(item => <li key={item.workflowId}>
        <button type="button" onClick={() => setSelected(item)}>{item.name}</button>
      </li>)}</ul>}
      {page > 1 ? <button type="button" onClick={() => setPage(current => current - 1)}>上一页</button> : null}
      {hasMore ? <button type="button" onClick={() => setPage(current => current + 1)}>下一页</button> : null}
    </> : null}
    {!loading && selected ? <>
      <h3>{selected.name}</h3>
      {!runs.length ? <p>没有旧版云端运行记录。</p> : <ul>{runs.map(run => <li key={run.runId}>
        <button type="button" aria-expanded={detail?.runId === run.runId} onClick={() => setDetail(detail?.runId === run.runId ? undefined : run)}>
          {new Date(run.createdAt).toLocaleString()} · {statusLabels[run.status] ?? run.status}
        </button>
      </li>)}</ul>}
      {detail?.output !== undefined ? <details open><summary>运行输出</summary><pre className="wf-browser-history-output">{JSON.stringify(detail.output, null, 2)}</pre></details> : null}
    </> : null}
  </WorkflowDialog>;
}
