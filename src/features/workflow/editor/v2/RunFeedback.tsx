import { useState, type ReactNode } from "react";
import { downloadResult } from "./resultRows";
import { CheckCircle2, CircleAlert } from "lucide-react";
import type { JsonValue, WorkflowDefinitionV2, WorkflowDocumentV2, WorkflowRunV2, WorkflowStepV2 } from "../../domain/v2/types";
import { runUsage } from "../../domain/v2/runUsage";
import { FinalRunResult, ToolStepOutput, type PresentedResult } from "./RunOutput";
import { runStatusLabels } from "./executionObservation";
import { RunInputSnapshot } from "./RunInputSnapshot";

// A retained result is presentation data. It cannot authorize a replay or a new grade.
export type SavedRunOutput = {
  runId: string; startedAt: string; finishedAt: string; output: JsonValue;
  document: WorkflowDocumentV2; steps: WorkflowStepV2[]; references: WorkflowDefinitionV2[];
};
type RecordView = Pick<WorkflowRunV2, "runId" | "revision" | "startedAt" | "finishedAt" | "inputReuse" | "output" | "status">;

export function savedResultView(saved: SavedRunOutput): RecordView {
  return { runId: saved.runId, revision: saved.document.definition.revision, startedAt: saved.startedAt,
    finishedAt: saved.finishedAt, output: saved.output, status: "success" };
}

export function runTime(record: Pick<RecordView, "startedAt" | "finishedAt">) {
  if (!record.startedAt || !record.finishedAt) return null;
  const ms = Date.parse(record.finishedAt) - Date.parse(record.startedAt);
  if (!Number.isFinite(ms) || ms < 0) return null;
  return ms < 1000 ? ms + " 毫秒" : (ms / 1000).toFixed(1) + " 秒";
}

function StepDisclosure({title, children}:{title:ReactNode; children:ReactNode}) {
  const [open,setOpen]=useState(false);
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{title}</summary>
    {open && children}
  </details>;
}

export function FeedbackSteps({ steps, definition, onLocate }: {
  steps: WorkflowStepV2[]; definition: WorkflowDefinitionV2; onLocate?:(step:WorkflowStepV2)=>void;
}) {
  return <>
    <h3>执行步骤</h3>
    {!steps.length&&<p>未记录执行步骤。</p>}
    {steps.map(step => <StepDisclosure key={step.stepId + "-" + step.attempt} title={<>{definition.nodes.find(node => node.id === step.nodeId)?.label ?? step.nodeId} · 执行序号 {step.invocation} · {runStatusLabels[step.status] ?? (step.status === "completed" ? "完成" : step.status)} · {runTime(step) ?? "耗时未记录"}</>}>
      {onLocate && !step.graphPath?.length && definition.nodes.some(n=>n.id===step.nodeId) && <button type="button" onClick={()=>onLocate(step)}>定位节点</button>}
      {step.error&&<p>{step.error.message}</p>}
      {step.recovery&&<p>{step.recovery.message}</p>}
      {step.input!==undefined&&<details><summary>输入</summary><pre>{JSON.stringify(step.input,null,2)}</pre></details>}
      <ToolStepOutput step={step}/>
      <details><summary>步骤技术详情</summary><pre>{JSON.stringify(step,null,2)}</pre></details>
    </StepDisclosure>)}
  </>;
}

export function RunFeedback({ record, source, status, result, loading, detail, steps, definition, references,
  inputLocked, currentRevision, onCopy, copyNotice, extra, environment, actions, input }: {
  record: RecordView; source: string; status: string; result: PresentedResult | null; loading: boolean;
  detail: boolean; steps: WorkflowStepV2[]; definition?: WorkflowDefinitionV2; references: WorkflowDefinitionV2[];
  inputLocked: boolean; currentRevision: number; onCopy(): void; copyNotice?: ReactNode;
  extra?: ReactNode; input?: ReactNode; environment: ReactNode; actions: ReactNode;
}) {
  const [raw,showRaw]=useState(false);
  const success = record.status === "success";
  const Icon = success ? CheckCircle2 : CircleAlert;
  const time = runTime(record);
  const usage = detail && definition ? runUsage(steps, definition, references) : undefined;
  const unavailable = "未记录";
  const tokens = !usage || (usage.missingReceipts && usage.missingReceipts === usage.calls)
    ? unavailable : usage.tokens + (usage.missingReceipts ? "（部分）" : "");
  return <div className="wf-outcome">
    <div className="wf-outcome-line">
      <strong className={success ? "ok" : "issue"}><Icon size={16}/>{status}</strong>
      <span>{source} · 工作流 v{record.revision}{record.startedAt && " · "+new Date(record.startedAt).toLocaleString("zh-CN",{hour12:false})}</span>
    </div>
    {(success || record.output !== undefined) && <section>
      <h3>{success ? "最终输出" : "停止时流程数据"}</h3>
      <div className="wf-readable-output">{loading ? <p role="status">正在读取运行结果…</p> :
        result && <FinalRunResult result={result} steps={success ? steps.filter(step=>step.runId===record.runId) : []}/>}</div>
      <div className="wf-output-actions">
        <button type="button" disabled={loading || !result} onClick={onCopy}>复制结果</button>
        {record.output!==undefined && <button type="button" onClick={()=>downloadResult("运行结果-v"+record.revision+".json",JSON.stringify(record.output,null,2),"application/json")}>下载 JSON</button>}
        {copyNotice}
      </div>
      {record.output !== undefined && <details onToggle={event=>showRaw(event.currentTarget.open)}><summary>原始输出 JSON</summary>{raw&&<pre>{JSON.stringify(record.output,null,2)}</pre>}</details>}
    </section>}
    {extra}
    <dl className="wf-outcome-metrics" aria-label="执行指标">
      <div><dt>执行步骤</dt><dd>{detail ? steps.length : unavailable}</dd></div>
      <div><dt>总耗时</dt><dd>{time ?? unavailable}</dd></div>
      <div><dt>模型调用</dt><dd>{usage ? usage.calls + " 次" : unavailable}</dd></div>
      <div><dt>Token</dt><dd>{tokens}</dd></div>
    </dl>
    <section className="wf-outcome-facts">
      {input??<RunInputSnapshot run={record} currentRevision={currentRevision} readOnly={inputLocked}/>}
      <details>
        <summary>用量明细</summary>
        <p>{!usage ? "没有完整的步骤记录。" : !usage.calls ? "本次运行没有调用模型。" :
          usage.missingReceipts ? "部分调用没有返回用量。" : "用量来自本次运行的模型回执。"}</p>
        {steps.filter(s => s.modelUsage).map(s => <p key={s.stepId}>
          {s.modelUsage?.model ?? "模型"} · 输入 {s.modelUsage?.inputTokens ?? unavailable} / 输出 {s.modelUsage?.outputTokens ?? unavailable} Token
        </p>)}
      </details>
      <details><summary>执行环境与运行版本</summary>{environment}</details>
    </section>
    {actions && <div className="wf-outcome-actions">{actions}</div>}
  </div>;
}
