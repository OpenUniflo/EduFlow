import { inputName, outputName, outputText, type OutputSources } from "./outputPresentation";
import type { PracticeTask } from "./model";
import {inputOrigin} from "../learningPoints/outputContract";
import { useMemo } from "react";
import type { OutputSnapshot, OutputVersion } from "../learningPoints/outputSnapshot";

type Selection = {version:OutputVersion; body:OutputSnapshot};
export type OutputChange = {input:string; current:Selection; candidate:Selection};

// Limit the summary, not the actual snapshots or the student's ability to inspect them.
const limit = 8;
function changedFields(before: unknown, after: unknown) {
  const changes: string[] = [];
  function compare(a: unknown, b: unknown, path: string) {
    if (a === b || changes.length > limit) return;
    if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
      const left = a as Record<string,unknown>, right = b as Record<string,unknown>;
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
        if (changes.length > limit) break;
        const field = Array.isArray(a) ? path+"["+key+"]"
          : /^[a-zA-Z_]\w*$/.test(key) ? path+"."+key : path+"["+JSON.stringify(key)+"]";
        if (!Object.prototype.hasOwnProperty.call(left,key)) changes.push("新增 "+field);
        else if (!Object.prototype.hasOwnProperty.call(right,key)) changes.push("移除 "+field);
        else compare(left[key],right[key],field);
      }
    } else changes.push("修改 "+path);
  }
  compare(before,after,"内容");
  return changes;
}

export function OutputComparison({change, pending, cancel, confirm, sources, task}:{
  sources?:OutputSources; task?:PracticeTask;
  change:OutputChange; pending:boolean; cancel():void; confirm():void;
}) {
  const {current,candidate,input}=change;
  const changes=useMemo(()=>changedFields(current.body.value,candidate.body.value),[current,candidate]);
  const label="对比引用 · "+inputName(input,task);
  return <section aria-label={label}>
    <h3>{label} · v{current.version.version} → v{candidate.version.version}</h3>
    {changes.length ? <>
      <ul>{changes.slice(0,limit).map((text,i)=><li key={i}>{text}</li>)}</ul>
      {changes.length>limit && <p>这里只列出前 {limit} 处变化，请展开两版核对完整内容。</p>}
    </> : <p>两版内容一致，引用的版本记录不同。</p>}
    {[current,candidate].map((item,i)=><details key={item.version.id} open={item.body.type==="text"}>
      <summary>{i ? "准备选用" : "当前引用"} · {outputName(item.version,sources)} · v{item.version.version} · {new Date(item.version.created_at).toLocaleString()}</summary>
      <pre className="cw-answer-text">{outputText(item.body.value)}</pre>
    </details>)}
    <details><summary>核对来源标识</summary>
      {[current,candidate].map((item,i)=><p key={item.version.id}>{i ? "准备选用" : "当前引用"} · {inputOrigin(item.version)} · v{item.version.version}</p>)}
    </details>
    <p>切换仅影响当前编辑中的引用，已提交的作品保持原版。{candidate.body.type==="text" && "已写入答案的文字会保留，请核对后再提交。"}</p>
    <button type="button" disabled={pending} onClick={cancel}>保留 v{current.version.version}</button>
    <button type="button" disabled={pending} onClick={confirm}>确认改用 v{candidate.version.version}</button>
  </section>;
}
