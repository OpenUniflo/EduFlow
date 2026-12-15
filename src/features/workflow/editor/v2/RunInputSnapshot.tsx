import type { WorkflowRunV2 } from "../../domain/v2/types";
import { StructuredValue } from "./RunOutput";
import { pointerLabel, reuseReasonLabel, runRevisionNotice } from "./runInputReuse";

export function RunInputSnapshot({ run, currentRevision, readOnly = false, historical = false }: { run: Pick<WorkflowRunV2, "inputReuse" | "revision">; currentRevision: number; readOnly?: boolean; historical?: boolean }) {
  const reuse = run.inputReuse;
  const fields = reuse?.fields ?? [];
  const removed = reuse?.removedFields ?? [];
  const revisionNotice = runRevisionNotice(run.revision, currentRevision);
  return <details className="wf-run-input-snapshot">
    <summary>启动输入快照 · 保存版本 {run.revision} · {!reuse?.available ? "不可用" : reuse.complete ? "完整" : "部分脱敏"}</summary>
    <p className="wf-field-note">{historical ? "这是该次运行保存的输入快照，仅供查看。已脱敏字段不会显示。" : readOnly ? "这里显示本次运行的调用方输入。重新运行时使用当前案例的输入，不会复用脱敏字段。" : "快照只显示可复用的输入。重跑前请补齐缺失或已脱敏的字段。"}</p>
    {revisionNotice ? <p role="status">{revisionNotice}</p> : null}
    {fields.length ? <dl className="wf-data-fields">{fields.map(field => <div key={field.pointer}><dt>{pointerLabel(field.pointer)}</dt><dd><StructuredValue value={field.value}/></dd></div>)}</dl> : <p>{reuse?.reason ?? "此运行没有可展示的输入快照。"}</p>}
    {removed.length ? <details><summary>未包含的输入字段（{removed.length}）</summary><ul>{removed.map((field, index) => <li key={index}>{pointerLabel(field.pointer)}：{reuseReasonLabel(field.reason)}</li>)}</ul></details> : null}
  </details>;
}
