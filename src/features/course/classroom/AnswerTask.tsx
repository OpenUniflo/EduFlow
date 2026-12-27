import {inputOrigin} from "../learningPoints/outputContract";
import {deliveryActions,withdrawDelivery,startDelivery,submitDelivery} from "./practiceCommands";
import {usePracticeInputs} from "./usePracticeInputs";
import {PracticeOutputs, SelectedInputs} from "./PracticeOutputs";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { assertSubmissionSafe } from "@/shared/learning/submissionPrivacy";
import { buildPracticeResponse, draftFromPracticeResult, practiceWithdrawConfirmation } from "../practice/practiceModel";
import { classRequest, statusText } from "./client";
import type { PracticeDelivery } from "./model";
import { TaskBrief } from "./PublishPanel";
import { receiptUrl } from "./receiptLinks";
import type { ClassSubmission } from "./SubmittedWorkflow";

type Draft = {note:string;link:string};
function readDraft(key:string):Draft {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (saved && typeof saved.note==="string" && typeof saved.link==="string") return saved;
  } catch { /* A private tab may disallow storage. */ }
  return {note:"",link:""};
}

export function AnswerTask({d,owner,close}:{d:PracticeDelivery;owner:string;close():void}) {
  const key = JSON.stringify(["class-answer",owner,d.id,d.releaseId]);
  const [draft,setDraft] = useState(() => readDraft(key));
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const pending = useRef(false);
  const {latest,task} = d;
  const linked=usePracticeInputs(owner,d);
  const editable = linked.actions.canStart;
  const response = buildPracticeResponse("unified",{...draft,attachmentIds:[],attachmentNames:[]});
  function edit(value:Pick<Draft,"note"|"link">) {
    const next = value;
    setDraft(next);
    setError("");
    try { sessionStorage.setItem(key,JSON.stringify(next)); }
    catch { setError("本页无法保存草稿，请在离开前自行保留内容。"); }
  }
  async function act(action:()=>Promise<void>) {
    if (pending.current) return;
    pending.current=true;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : "操作失败，请刷新核对。"); }
    finally { pending.current=false; setBusy(false); }
  }
  async function submit() {
    if (!linked.actions.canSubmit || response?.kind!=="answer") return;
    assertSubmissionSafe(response);
    await linked.verify();
    if(Object.values(linked.selected).some(v=>!response.text.includes(String(v.body.value)))) throw Error("回答中缺少所选成果，请重新载入或取消引用。");
    const references=Object.entries(linked.selected).map(([field,item])=>
      field+" · "+inputOrigin(item.version)+" · v"+item.version.version);
    if (!window.confirm(["确认提交这份回答给教师批阅？",response.text,...references].join("\n\n"))) return;
    await submitDelivery(owner,d,{version:2,response},linked.inputs);
    edit({note:"",link:""});
  }
  async function restore(id:string) {
    const {submission,historyOnly} = await classRequest<ClassSubmission>("own-submission",{id,delivery:d.id});
    if (historyOnly) throw Error("本次提交仅可作为历史记录查看。");
    if (submission.delivery_id!==d.id || !submission.response) throw Error("无法读取原回答。");
    if (!response || window.confirm("用上次提交的内容替换当前草稿？")) {
      const {note,link} = draftFromPracticeResult(submission.response);
      edit({note,link});
    }
  }

  return <main className="cw-page"><article className="cw-answer">
    <button onClick={close}>返回课程</button>
    <p>{d.className} · 题面 v{d.revision} · {statusText(latest?.status,d.started)}</p>
    <h1>{task.title}</h1>
    <section className="cw-card"><TaskBrief task={task}/></section>
    <PracticeOutputs owner={owner} d={d} linked={linked} onSelect={editable && d.started ? (input,item,body)=>{
      if(body.type!=="text") throw Error("请选择文字成果。");
      linked.select(input,item,body);
      const value=String(body.value);
      edit({link:draft.link,note:draft.note.includes(value) ? draft.note : [draft.note,value].filter(Boolean).join("\n")});
    } : undefined} answer={response?.kind==="answer" ? response.text : undefined}/>
    {d.blocked && <p role="status">{d.blocked}</p>}
    {latest?.feedback && <p>教师评语 · {latest.feedback}</p>}
    {editable && (!d.started
      ? <button className="cw-primary" disabled={busy} onClick={()=>void act(async()=>{
          await startDelivery(d);
        })}>开始作答</button>
      : <form className="cw-card" onSubmit={event=>{event.preventDefault();void act(submit);}}>
        <h2>我的回答</h2>
        <label>文字说明<textarea rows={7} disabled={busy} maxLength={12000} value={draft.note}
          onChange={e=>edit({note:e.target.value,link:draft.link})}/></label>
        <label>作品链接（可选）<input type="url" placeholder="https://" disabled={busy} value={draft.link}
          onChange={e=>edit({note:draft.note,link:e.target.value})}/></label>
        <p>至少填写一项，共限 12000 字。草稿仅保留在当前标签页，请勿提交密码或私密链接。</p>
        <SelectedInputs selected={linked.selected}/>
        {!!linked.submission.missing.length && <p role="status">提交前请选择必需的成果 · {linked.submission.missing.map(link=>link.input).join("、")}</p>}
        <button className="cw-primary" disabled={busy || !linked.actions.canSubmit || response?.kind!=="answer" || response.text.length>12000}>提交回答</button>
      </form>)}
    {error && <p role="alert">{error}</p>}
    {!!d.history.length && <h2>提交记录</h2>}
    {d.history.map(item=><section className="cw-card" key={item.id}>
      <Link to={receiptUrl(d.id,item.id)} state={{fromReceiptButton:true}}>
        {new Date(item.created_at).toLocaleString()} · {item.withdrawn_at ? "已撤回" : statusText(item.status)} · 查看提交
      </Link>
      {editable && d.started && <button disabled={busy} onClick={()=>void act(()=>restore(item.id))}>载入回答</button>}
      {deliveryActions(d).canWithdraw(item) && <button disabled={busy} onClick={()=>void act(async()=>{
        const prompt=practiceWithdrawConfirmation();
        if (window.confirm(prompt.title+"\n"+prompt.description)) await withdrawDelivery(d,item.id);
      })}>撤回提交</button>}
    </section>)}
  </article></main>;
}
