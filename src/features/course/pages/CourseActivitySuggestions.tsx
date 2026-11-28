import { useState } from "react";
import { apiRequest } from "@/shared/api/apiClient";

type Standard = { id:string; version:number; title:string };
type Draft = { id:string; activities:Array<{method:string;title:string;explanation:string;question:string;options:string[];correctIndex:number;rationale:string;hint:string}> };

export function CourseActivitySuggestions({courseId}:{courseId:string}) {
  const [items,setItems]=useState<Standard[]>([]);
  const [selected,setSelected]=useState("");
  const [draft,setDraft]=useState<Draft>();
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const endpoint="/api/course-authoring?courseId="+encodeURIComponent(courseId);
  async function submit(action:"activity-gaps"|"suggest-activities"|"publish-activities") {
    const standard=items.find(s=>s.id===selected);
    setBusy(true);setMessage("");
    try {
      const request={method:"POST",body:JSON.stringify({action,id:standard?.id,version:standard?.version,proposalId:draft?.id})};
      if(action==="activity-gaps") {
        const result=await apiRequest<{standards:Standard[]}>(endpoint,request);
        setItems(result.standards);setDraft(undefined);setSelected(result.standards[0]?.id ?? "");
        setMessage(result.standards.length ? "选择要补充学法的课程标准。" : "已关联标准均有案例与引导练习。");
      } else if(action==="suggest-activities") {
        setDraft(undefined);
        setDraft(await apiRequest<Draft>(endpoint,request));
      } else {
        const result=await apiRequest<{added:number}>(endpoint,request);
        setMessage(result.added ? "已发布 "+result.added+" 个教学活动，可在课程路线中使用。" : "课程已有对应活动。");
        setDraft(undefined);setItems(items.filter(s=>s.id!==selected));setSelected("");
      }
    } catch(error) {setMessage(error instanceof Error ? error.message : "操作未完成，请重试。");}
    finally {setBusy(false);}
  }
  return <details><summary>补充课程学习活动</summary>
    <button type="button" disabled={busy} onClick={()=>void submit("activity-gaps")}>检查案例与引导练习</button>
    {items.length>0 && <><label>课程标准<select value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setDraft(undefined);}}>
      <option value="">选择学习标准</option>{items.map(s=><option key={s.id} value={s.id}>{s.title}</option>)}
    </select></label><button type="button" disabled={busy||!selected} onClick={()=>void submit("suggest-activities")}>生成教学建议</button></>}
    {draft && <><p>请核对示例、正确答案和提示。这些活动用于学习，独立检查另行评定。</p>
      {draft.activities.map(a=><section key={a.method}><h4>{a.method==="example"?"案例":"引导练习"} · {a.title}</h4>
        <p>{a.explanation}</p><p>{a.question}</p><ol>{a.options.map((o,i)=><li key={o}>{o}{i===a.correctIndex?"（正确）":""}</li>)}</ol><p>{a.rationale}</p><p>提示 · {a.hint}</p></section>)}
      <button type="button" disabled={busy} onClick={()=>void submit("publish-activities")}>确认发布缺少的学法</button></>}
    <p role="status">{busy?"正在处理…":message}</p>
  </details>;
}
