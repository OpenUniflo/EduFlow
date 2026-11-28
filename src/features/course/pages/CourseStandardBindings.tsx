import { useState } from "react";
import { apiRequest } from "@/shared/api/apiClient";

type Proposal = { rubric: string[]; bindings: { rubric:string; id:string; version:number; title:string; reason:string }[]; gaps:string[] };

export function CourseStandardBindings({ courseId, assignments }: {
  courseId:string; assignments: { id:string; title:string }[]
}) {
  const [task,setTask] = useState(assignments[0]?.id ?? "");
  const [proposal,setProposal] = useState<Proposal>();
  const [approved,setApproved] = useState<string[]>([]);
  const [status,setStatus] = useState("");
  const [busy,setBusy] = useState(false);
  const [items,setItems]=useState<Array<{criterion_id:string;criterion_version:number;rubric_text:string}>>([]);
  const [chosen,setChosen]=useState(0);
  const [wording,setWording]=useState("");
  async function reword(apply=false) {
    setBusy(true);setStatus("");
    try {
      const selected=items[chosen];
      const data=await apiRequest<{items?:typeof items}>("/api/course-authoring?courseId="+encodeURIComponent(courseId),{
        method:"POST",body:JSON.stringify({assignmentId:task,action:apply?"reword-rubric":"bound-rubric",
          id:selected?.criterion_id,version:selected?.criterion_version,previous:selected?.rubric_text,next:wording})
      });
      setItems(data.items ?? []);setChosen(0);setWording(data.items?.[0]?.rubric_text ?? "");
      setStatus(apply?"量规文字已更新，标准版本和既有作品证明已保留。":data.items?.length?"":"当前作业尚无已确认的量规关联。");
    } catch(error){setStatus(error instanceof Error?error.message:"读取或保存失败");}
    finally{setBusy(false);}
  }
  if (!assignments.length) return null;
  async function submit(approve: boolean) {
    setBusy(true); setStatus("");
    try {
      if (approve && proposal) {
        const result = await apiRequest<{count:number}>("/api/learning",{method:"POST",body:JSON.stringify({
          action:"approve-standard-bindings",courseId,assignmentId:task,rubric:proposal.rubric,bindings:proposal.bindings.filter(row => approved.includes(row.rubric))
        })});
        setStatus(`已保存 ${result.count} 项标准关联`); setProposal(undefined);
      } else {
        setApproved([]);
        setProposal(await apiRequest<Proposal>("/api/learning",{method:"POST",body:JSON.stringify({
          action:"preview-standard-bindings", courseId, assignmentId:task
        })}));
      }
    } catch (error) { setStatus(error instanceof Error ? error.message : "操作失败，请重试"); }
    finally { setBusy(false); }
  }
  return <details><summary>检查作业与学习标准</summary>
    <label>作业<select disabled={busy} value={task} onChange={event => {
      setItems([]);setTask(event.target.value); setStatus(""); setProposal(undefined);
    }}>{assignments.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
    <button type="button" disabled={busy} onClick={() => void submit(false)}>查看关联建议</button>
    {proposal && <><ul>{proposal.bindings.map(row => <li key={row.rubric}>
      <label><input type="checkbox" checked={approved.includes(row.rubric)} onChange={event => setApproved(event.target.checked ? [...approved,row.rubric] : approved.filter(text => text !== row.rubric))} />{row.rubric}</label> → {row.title}（v{row.version}）<p>{row.reason}</p>
    </li>)}{proposal.gaps.map(text => <li key={text}>{text} · 暂无可确认的等价标准</li>)}</ul>
    {proposal.bindings.length ? <button disabled={busy || !approved.length} type="button" onClick={() => void submit(true)}>确认采用所选关联</button>
      : !proposal.gaps.length && <p>已有标准关联均有效。</p>}</>}
    <button disabled={busy} onClick={()=>void reword()}>修订已关联量规的表述</button>
    {items.length>0 && <section><label>原量规<select disabled={busy} value={chosen} onChange={e=>{const i=Number(e.target.value);setChosen(i);setWording(items[i].rubric_text);}}>
      {items.map((item,i)=><option key={item.criterion_id} value={i}>{item.rubric_text}</option>)}</select></label>
      <label>等价的新表述<textarea value={wording} onChange={e=>setWording(e.target.value)}/></label>
      <p>仅用于澄清措辞。若达标要求有变，请另行审核标准版本。</p>
      <button disabled={busy||!wording.trim()||wording.trim()===items[chosen].rubric_text} onClick={()=>void reword(true)}>确认要求等价并保存</button></section>}
    <span role="status">{busy ? "正在处理…" : status}</span>
  </details>;
}
