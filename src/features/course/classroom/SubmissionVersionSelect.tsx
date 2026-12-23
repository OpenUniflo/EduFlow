import { statusText } from "./client";
import type { ClassReceiptSummary } from "./receiptLinks";
import type { ClassSubmission } from "./SubmittedWorkflow";

type Props = {
  entry: ClassSubmission;
  taskVersions?: ClassReceiptSummary[];
  onVersion(id: string): void;
};

export function SubmissionVersionSelect({entry, taskVersions, onVersion}: Props) {
  const counts = new Map<string, number>();
  for (const v of taskVersions ?? []) {
    const key = v.revision + ":" + v.attempt;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return <label>提交版本
    <select aria-label="提交历史" value={entry.submission.id} onChange={event => onVersion(event.target.value)}>
      {taskVersions?.length ? taskVersions.map(v => (
        <option key={v.id} value={v.id}>
          {v.roundNumber && <>第 {v.roundNumber} 轮 · </>}第 {v.attempt} 次 · 题面 v{v.revision} · {v.withdrawnAt ? "已撤回" : statusText(v.status)}
          {(counts.get(v.revision + ":" + v.attempt) ?? 0) > 1 && " · " + new Date(v.time).toLocaleString("zh-CN")}
        </option>
      )) : entry.versions.map((v, i) => (
        <option key={v.id} value={v.id}>第 {entry.versions.length-i} 次 · {v.withdrawn_at ? "已撤回" : statusText(v.status)}</option>
      ))}
    </select>
  </label>;
}
