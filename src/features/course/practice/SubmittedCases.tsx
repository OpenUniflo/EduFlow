import type { AssignmentCaseResult, SelectedResultReceipt } from "@/shared/learning/assignmentAttempt";
import type { PracticeSettings } from "../classroom/model";
import { outputText } from "../classroom/outputPresentation";
import { resultOptions } from "./resultContract";
import { resultFieldLabel } from "./resultPresentation";
import "./selectedResults.css";

type Props = {
  cases?: readonly { id: string }[];
  rows?: readonly AssignmentCaseResult[];
  bindings?: SelectedResultReceipt["inputVersions"];
  format?: (value: unknown) => string;
  /** Only projected fields from the frozen task can name a receipt value. */
  outputSchema?: PracticeSettings["outputSchema"];
};

export function SubmittedCases({ rows, bindings, format = outputText, cases, outputSchema }: Props) {
  if (!rows?.length) return null;
  // Preserve repeat runs and keep legacy rows absent from the question last.
  const order = new Map(cases?.map((item, i) => [item.id, i]));
  const ordered = order.size ? [...rows].sort((a, b) =>
    (order.get(a.caseId) ?? order.size) - (order.get(b.caseId) ?? order.size)) : rows;
  const labels = new Map(resultOptions(outputSchema).map(option => [option.field, resultFieldLabel(option)]));
  return <section className="cw-receipt-cases">
    <h4>本机运行声明 · {rows.length} 次</h4>
    <p>由学生设备提供，未经服务端复跑，不作为自动成绩。</p>
    {ordered.map(row => {
      // A selected receipt stores flat JSON pointer keys. Never expand the
      // schema or inspect the original run to fill in unsubmitted values.
      const values = labels.size && row.output && typeof row.output === "object" && !Array.isArray(row.output)
        ? Object.entries(row.output) : [];
      return <div key={row.runId} className="cw-receipt-case">
        <details>
          <summary>{row.name} · v{row.revision}<span>运行凭证</span></summary>
          <p className="cw-answer-text">运行编号 {row.runId}</p>
          {Object.entries(bindings?.find(b => b.runId === row.runId)?.fields ?? {}).map(([name, version]) =>
            <p key={name} className="cw-answer-text">引用版本 · {name} · {version}</p>)}
          {!values.length && row.output != null && <pre className="cw-answer-text">{format(row.output)}</pre>}
        </details>
        {values.length > 0 && <dl>{values.map(([field, value]) => {
          const label = labels.get(field);
          return <div key={field}>
            <dt>{label?.name ?? field}</dt>
            <dd className="cw-answer-text">{format(value)}{label?.unit && " " + label.unit}</dd>
          </div>;
        })}</dl>}
      </div>;
    })}
  </section>;
}
