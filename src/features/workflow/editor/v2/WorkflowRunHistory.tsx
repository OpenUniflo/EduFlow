import {CompareRuns,runFiles,outputPreview} from "./CompareRuns";
import { CheckCircle2, Clock3, History, Loader2, X, XCircle } from "lucide-react";
import { useId, useState } from "react";
import type { WorkflowRunV2 } from "../../domain/v2/types";
import { formatRunDuration, relativeRunTime, runElapsed, runEnvironmentLabel, runInputSummary, runStatusTone } from "../../domain/v2/runSummary";
import { workflowQueueWaitNotice } from "../../domain/v2/runMessages";
import { runStatusLabels } from "./executionObservation";
import { readableAnswer } from "./RunOutput";

export function WorkflowRunHistory({ runs, observed, selectedId, open, onOpen, onClose }: {
  runs: WorkflowRunV2[];
  observed: WorkflowRunV2 | null;
  selectedId?: string;
  open: boolean;
  onOpen: (run: WorkflowRunV2) => void;
  onClose: () => void;
}) {
  const headingId = useId();
  const [compare,setCompare]=useState(false);
  const [status, setStatus] = useState("");
  const current = observed ? [observed, ...runs.filter(run => run.runId !== observed.runId)] : runs;
  const ordered = [...current].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const visible = status ? ordered.filter(run => run.status === status) : ordered;

  return <section className={`wf-history-dock${open ? " open" : ""}`} hidden={!open} aria-labelledby={headingId}>
    {compare&&open&&ordered.length>=2&&<CompareRuns runs={ordered} close={()=>setCompare(false)}/>}
    <header>
      <h2 id={headingId} tabIndex={-1}><History size={15} aria-hidden="true"/>运行历史 · {current.length}</h2>
      {ordered.length>=2&&<button type="button" className="wf-compare-open" onClick={()=>setCompare(true)}>对比运行</button>}
      {current.length ? <select aria-label="筛选运行状态" value={status} onChange={event => setStatus(event.target.value)}>
        <option value="">全部状态</option>
        {Object.entries(runStatusLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select> : null}
      <button type="button" className="wf-history-collapse" aria-label="收起运行历史" title="收起运行历史" onClick={onClose}><X size={15} aria-hidden="true"/></button>
    </header>
    <div className="wf-history-list">
      {visible.length ? visible.map(run => {
        const tone = runStatusTone(run.status);
        const Icon = tone === "failed" || tone === "cancelled" ? XCircle : tone === "running" ? Loader2 : tone === "waiting" ? Clock3 : CheckCircle2;
        const label = runStatusLabels[run.status] ?? run.status;
        const input = runFiles(run)||runInputSummary(run, 60);
        const summary = outputPreview(run)||readableAnswer(run.output ?? run.finalState)?.replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
        const queueNotice = workflowQueueWaitNotice(run);
        return <button type="button" className="wf-history-row" key={run.runId} data-run-id={run.runId}
          aria-pressed={selectedId === run.runId}
          aria-label={`${label} · ${input}${summary ? ` · ${summary.slice(0, 120)}` : ""}`}
          title={`${label} · 版本 ${run.revision}${run.referenceCount ? ` · 固定引用 ${run.referenceCount}` : ""}`}
          onClick={() => onOpen(run)}>
          <span className={`wf-history-status ${tone}`} aria-hidden="true"><Icon size={15}/></span>
          <span className="wf-history-title">{input}
            {queueNotice ? <span className="wf-history-wait-note">{queueNotice}</span> : summary ? <small className="wf-history-result-summary">{summary}</small> : null}
          </span>
          <span className="wf-history-duration">{formatRunDuration(runElapsed(run)) || "—"}</span>
          <time className="wf-history-relative" dateTime={run.createdAt}>{relativeRunTime(run.createdAt) || "时间未知"}</time>
          <span className="wf-run-env-tag">{runEnvironmentLabel(run)}</span>
        </button>;
      }) : <p>{current.length ? "没有匹配的运行记录。" : "还没有运行记录。完成运行后可在这里查看结果与快照。"}</p>}
    </div>
  </section>;
}
