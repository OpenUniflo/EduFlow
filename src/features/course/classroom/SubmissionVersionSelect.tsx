import { ChevronDown } from "lucide-react";
import { reviewStatusLabel } from "../review/reviewQueue";
import {Link,useSearchParams} from "react-router-dom";
import { statusText } from "./client";
import type { ClassReceiptSummary } from "./receiptLinks";
import type { ClassSubmission } from "./SubmittedWorkflow";

type Props = {
  entry: ClassSubmission;
  teacher?: boolean;
  compact?: boolean;
  taskVersions?: ClassReceiptSummary[];
  onVersion(id: string): void;
};

export function SubmissionVersionSelect({entry, teacher, taskVersions, onVersion, compact}: Props) {
  const [query]=useSearchParams();
  const compare=teacher && entry.review?.scope==="class" && !query.has("left") && !query.has("right");
  const earlier=compare ? entry.versions.filter(item=>item.id!==entry.submission.id && !item.withdrawn_at) : [];
  const counts = new Map<string, number>();
  for (const v of taskVersions ?? []) {
    const key = v.revision + ":" + v.attempt;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  function label(item:ClassSubmission["versions"][number]) {
    if(item.withdrawn_at)return "已撤回";
    const status=statusText(item.status);
    if(!teacher)return status;
    return reviewStatusLabel(item.status,item.id===entry.submission.id?entry.review:undefined,status);
  }
  const attempt=taskVersions?.find(v=>v.id===entry.submission.id)?.attempt ??
    entry.versions.length-entry.versions.findIndex(v=>v.id===entry.submission.id);
  return <><label className={compact?"cw-receipt-picker":undefined}>
    {compact ? <span aria-hidden>第 {attempt} 次提交<ChevronDown size={16}/></span>:"提交版本"}
    <select aria-label="提交历史" value={entry.submission.id} onChange={event => onVersion(event.target.value)}>
      {taskVersions?.length ? taskVersions.map(v => (
        <option key={v.id} value={v.id}>
          {v.roundNumber && <>第 {v.roundNumber} 轮 · </>}第 {v.attempt} 次 · 题面 v{v.revision} · {v.withdrawnAt ? "已撤回" : statusText(v.status)}
          {(counts.get(v.revision + ":" + v.attempt) ?? 0) > 1 && " · " + new Date(v.time).toLocaleString("zh-CN")}
        </option>
      )) : entry.versions.map((v, i) => (
        <option key={v.id} value={v.id}>第 {entry.versions.length-i} 次 · {label(v)}</option>
      ))}
    </select>
  </label>
  {earlier.length>0 && <details className="cw-compare-versions">
    <summary>对比这名学生的提交版本</summary>
    {earlier.map(item=>{
      const params=new URLSearchParams(query);
      for(const key of ["review","run","submission","case"])params.delete(key);
      params.set("left",item.id);
      params.set("right",entry.submission.id);
      return <Link key={item.id} to={"/teaching/compare?"+params}>与第 {entry.versions.length-entry.versions.indexOf(item)} 次对比 · {new Date(item.created_at).toLocaleString()}</Link>;
    })}
  </details>}
  </>;
}
