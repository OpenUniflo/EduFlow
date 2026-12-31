import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { WithdrawalDialog } from "./WithdrawalDialog";
import {deliveryActions,withdrawDelivery,startDelivery,submitDelivery} from "./practiceCommands";
import {usePracticeInputs} from "./usePracticeInputs";
import {PracticeOutputs, SelectedInputs} from "./PracticeOutputs";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ApiRequestError } from "@/shared/api/apiClient";
import { assertSubmissionSafe } from "@/shared/learning/submissionPrivacy";
import { buildPracticeResponse, draftFromPracticeResult } from "../practice/practiceModel";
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

export function AnswerTask({d,owner,close,recheck}:{d:PracticeDelivery;owner:string;close():void;recheck():void}) {
  const key = JSON.stringify(["class-answer",owner,d.id,d.releaseId]);
  const [draft,setDraft] = useState(() => readDraft(key));
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [review, setReview] = useState<"submit" | { restore: string } | { withdraw: string }>();
  const [unverified, setUnverified] = useState<PracticeDelivery>();
  const pending = useRef(false);
  const withdrawal = review && review !== "submit" && "withdraw" in review
    ? d.history.find(row => row.id === review.withdraw) : undefined;
  const {latest,task} = d;
  const linked=usePracticeInputs(owner,d);
  const editable = deliveryActions(d).canStart;
  const response = buildPracticeResponse("unified",{...draft,attachmentIds:[],attachmentNames:[]});
  function edit(value:Pick<Draft,"note"|"link">) {
    const next = value;
    setDraft(next);
    if (unverified !== d) setUnverified(undefined);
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
    setReview(undefined);
    if (d === unverified) return;
    if (!editable || response?.kind!=="answer") return;
    assertSubmissionSafe(response);
    await linked.verify();
    if(Object.values(linked.selected).some(v=>!response.text.includes(String(v.body.value)))) throw Error("回答中缺少所选成果，请重新载入或取消引用。");
    try {
      await submitDelivery(owner,d,{version:2,response},linked.inputs);
    } catch (failure) {
      if (failure instanceof ApiRequestError && [400, 422].includes(failure.status)) throw failure;
      // Keep the same command identity for an explicit retry, never resubmit on reconnect.
      setUnverified(d);
      recheck();
      return;
    }
    edit({note:"",link:""});
  }
  async function restore(id:string) {
    const {submission} = await classRequest<ClassSubmission>("own-submission",{id});
    if (submission.delivery_id!==d.id || !submission.response) throw Error("无法读取原回答。");
    const {note,link} = draftFromPracticeResult(submission.response);
    edit({note,link});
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
      : <form className="cw-card" onSubmit={event=>{event.preventDefault();if(!busy && d !== unverified) setReview("submit");}}>
        <h2>我的回答</h2>
        <label>文字说明<textarea rows={7} disabled={busy} maxLength={12000} value={draft.note}
          onChange={e=>edit({note:e.target.value,link:draft.link})}/></label>
        <label>作品链接（可选）<input type="url" placeholder="https://" disabled={busy} value={draft.link}
          onChange={e=>edit({note:draft.note,link:e.target.value})}/></label>
        <p>至少填写一项，共限 12000 字。草稿仅保留在当前标签页，请勿提交密码或私密链接。</p>
        <SelectedInputs selected={linked.selected}/>
        <button className="cw-primary" disabled={busy || d === unverified || response?.kind!=="answer" || response.text.length>12000}>提交回答</button>
      </form>)}
    {unverified && editable && <p role="status">{unverified === d
      ? "暂时无法确认提交结果，正在重新核对。"
      : "已重新读取任务，请核对提交记录。当前回答已保留，确认后才会再次提交。"}</p>}
    {error && <p role="alert">{error}</p>}
    {!!d.history.length && <h2>提交记录</h2>}
    {d.history.map(item=><section className="cw-card" key={item.id}>
      <Link to={receiptUrl(d.id,item.id)} state={{fromReceiptButton:true}}>
        {new Date(item.created_at).toLocaleString()} · {item.withdrawn_at ? "已撤回" : statusText(item.status)} · 查看提交
      </Link>
      {editable && d.started && <button disabled={busy} onClick={()=>response ? setReview({restore:item.id}) : void act(()=>restore(item.id))}>载入回答</button>}
      {deliveryActions(d).canWithdraw(item) && <button disabled={busy} onClick={()=>setReview({withdraw:item.id})}>撤回提交</button>}
    </section>)}
    {review === "submit" && editable && response?.kind === "answer" && <ConfirmDialog
      title="确认提交回答" confirmLabel="确认提交" cancelLabel="返回修改"
      onCancel={()=>setReview(undefined)} onConfirm={()=>void act(submit)}>
      <p>{d.className} · {task.title} · 第 {d.roundNumber ?? 1} 轮 · 题面 v{d.revision}</p>
      <p>以下内容将作为本次回答提交给教师批阅。</p>
      <blockquote className="cw-answer-text">{response.text}</blockquote>
      <SelectedInputs selected={linked.selected}/>
    </ConfirmDialog>}
    {review && review !== "submit" && "restore" in review && editable && <ConfirmDialog
      title="载入上次回答" confirmLabel="替换草稿" cancelLabel="保留草稿" danger
      onCancel={()=>setReview(undefined)}
      onConfirm={()=>{setReview(undefined); void act(()=>restore(review.restore));}}>
      <p>载入后会替换「{task.title}」的当前草稿，原提交记录会保留。</p>
    </ConfirmDialog>}
    {withdrawal && <WithdrawalDialog title={task.title} revision={d.revision}
      createdAt={withdrawal.created_at} busy={busy} onCancel={()=>setReview(undefined)}
      onConfirm={()=>{setReview(undefined); void act(async()=>{await withdrawDelivery(d,withdrawal.id);});}}/>}
  </article></main>;
}
