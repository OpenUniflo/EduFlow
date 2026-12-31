import {PracticeBlock} from "../practice/PracticeGapLinks";
import {deliveryActions,withdrawDelivery,startDelivery,submitDelivery} from "./practiceCommands";
import {usePracticeInputs} from "./usePracticeInputs";
import {PracticeOutputs, SelectedInputs} from "./PracticeOutputs";
import { useEffect, useRef, useState } from "react";
import {PracticeDialog,PracticeConfirmDialog,useSubmitConfirmation} from "../practice/PracticeConfirmDialog";
import { parsePracticeDraft } from "../practice/practiceDraftStorage";
import { Link } from "react-router-dom";
import { assertSubmissionSafe } from "@/shared/learning/submissionPrivacy";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import type { AssignmentResponse } from "@/shared/learning/assignmentAttempt";
import { AnswerWorkPicker,CreateAnswerWork } from "../practice/AnswerWorkPicker";
import { LinkedWorkDetails } from "../practice/LinkedWorkDetails";
import { freezeAnswerWork } from "../practice/answerSelection";
import type {WorkSelection} from "../practice/linkedAnswer";
import { assertPreviewUnchanged } from "../practice/practiceCommand";
import { workFields, buildPracticeResponse, draftFromPracticeResult, practiceWithdrawConfirmation } from "../practice/practiceModel";
import { classRequest, statusText } from "./client";
import type { PracticeDelivery } from "./model";
import { TaskBrief } from "./PublishPanel";
import { receiptUrl } from "./receiptLinks";
import { TaskRound } from "./TaskRound";
import type { ClassSubmission } from "./SubmittedWorkflow";

type Draft = {note:string;link:string;linkedWork?:WorkSelection};
type Answer = Extract<AssignmentResponse,{kind:"answer"}>;
function readDraft(key:string):Draft {
  try {
    const saved = parsePracticeDraft(JSON.parse(sessionStorage.getItem(key) ?? "null"));
    if (saved) return {note:saved.note,link:saved.link,linkedWork:saved.linkedWork};
  } catch { /* A private tab may disallow storage. */ }
  return {note:"",link:""};
}

export function AnswerTask({d,owner,close,recheck}:{d:PracticeDelivery;owner:string;close():void;recheck?():void}) {
  const key = JSON.stringify(["class-answer",owner,d.id,d.releaseId]);
  const [draft,setDraft] = useState(() => readDraft(key));
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const pending = useRef(false);
  const live=useRef(false);
  useEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  const [picker,setPicker]=useState<"pick"|"create">();
  const submitButton=useRef<HTMLButtonElement>(null);
  const {setSubmitTrigger,cancelSubmit}=useSubmitConfirmation();
  const [preview,setPreview]=useState<{answer:Answer;inputs:Record<string,string>}>();
  const [withdrawId,setWithdrawId]=useState<string>();
  const withdrawal=d.history.find(item=>item.id===withdrawId && deliveryActions(d).canWithdraw(item));
  const {latest,task} = d;
  const linked=usePracticeInputs(owner,d);
  const editable = linked.actions.canStart;
  const response = buildPracticeResponse("unified",{note:draft.note,link:draft.link,...workFields(draft.linkedWork),attachmentIds:[],attachmentNames:[]});
  function edit(value:Partial<Draft>) {
    const next = {...draft,...value};
    setPreview(undefined);
    setDraft(next);
    setError("");
    try { sessionStorage.setItem(key,JSON.stringify(next)); }
    catch { setError("本页无法保存草稿，请在离开前自行保留内容。"); }
  }
  function choose(linkedWork?:WorkSelection){
    setPicker(undefined);
    edit({linkedWork});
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
  async function submit(confirmed?:typeof preview) {
    if (!linked.actions.canSubmit || response?.kind!=="answer") return;
    assertSubmissionSafe(response);
    await linked.verify();
    if(Object.values(linked.selected).some(v=>!response.text.includes(String(v.body.value)))) throw Error("回答中缺少所选成果，请重新载入或取消引用。");
    if(!live.current)return;
    let answer=response;
    if(draft.linkedWork){
      if(!coursePreviewEnabled)throw Error("请回到原课程核对作品版本。");
      const linkedWork=await freezeAnswerWork({owner,task,deliveryId:d.id,releaseId:d.releaseId,inputs:linked.inputs},response.text,draft.linkedWork);
      if(!live.current)return;
      answer={...response,linkedWork};
      assertSubmissionSafe(answer);
    }
    const current={answer,inputs:linked.inputs};
    if(!confirmed){
      setSubmitTrigger(submitButton.current);
      setPreview(current);
      return;
    }
    assertPreviewUnchanged(confirmed,current);
    try {
      await submitDelivery(owner,d,{version:2,response:answer},linked.inputs);
    } catch(error) {
      // A lost response can mean the server already accepted this answer.
      // Read the authorized delivery first. Only a new confirmation can send.
      setPreview(undefined);
      cancelSubmit();
      if (error instanceof TypeError) recheck?.();
      throw error;
    }
    setSubmitTrigger(null);
    edit({note:"",link:"",linkedWork:undefined});
  }
  async function restore(id:string) {
    const {submission,historyOnly} = await classRequest<ClassSubmission>("own-submission",{id,delivery:d.id});
    if (historyOnly) throw Error("本次提交仅可作为历史记录查看。");
    if (submission.delivery_id!==d.id || !submission.response) throw Error("无法读取原回答。");
    if (!response || window.confirm("用上次提交的内容替换当前草稿？")) {
      const {note,link,linkedWork} = draftFromPracticeResult(submission.response);
      edit({note,link,linkedWork});
    }
  }

  return <main className="cw-page"><article className="cw-answer">
    <button onClick={close}>返回课程</button>
    <p>{d.className}</p>
    <TaskRound delivery={d}/>
    <h1>{task.title}</h1>
    <section className="cw-card"><TaskBrief task={task}/></section>
    <PracticeOutputs owner={owner} d={d} linked={linked} onSelect={editable && d.started ? (input,item,body)=>{
      if(body.type!=="text") throw Error("请选择文字成果。");
      linked.select(input,item,body);
      const value=String(body.value);
      edit({link:draft.link,note:draft.note.includes(value) ? draft.note : [draft.note,value].filter(Boolean).join("\n")});
    } : undefined} answer={response?.kind==="answer" ? response.text : undefined}/>
    <PracticeBlock delivery={d}/>
    {latest?.feedback && <p>教师评语 · {latest.feedback}</p>}
    {editable && (!d.started
      ? <button className="cw-primary" disabled={busy} onClick={()=>void act(async()=>{
          await startDelivery(d);
        })}>开始作答</button>
      : <form className="cw-card" onSubmit={event=>{event.preventDefault();void act(submit);}}>
        <h2>我的回答</h2>
        <label>文字说明<textarea data-local-answer rows={7} disabled={busy} maxLength={12000} value={draft.note}
          onChange={e=>edit({note:e.target.value,link:draft.link})}/></label>
        <label>作品链接（可选）<input data-local-answer type="url" placeholder="https://" disabled={busy} value={draft.link}
          onChange={e=>edit({note:draft.note,link:e.target.value})}/></label>
        {coursePreviewEnabled && <div className="ef-practice-work">
          <h3>关联作品（可选）</h3>
          {draft.linkedWork?<div className="ef-practice-linked-work">
            <strong>{draft.linkedWork.name} · v{draft.linkedWork.revision}</strong>
            <button type="button" disabled={busy} onClick={()=>setPicker("pick")}>更换</button>
            <button type="button" disabled={busy} onClick={()=>choose()}>取消关联</button>
          </div>:<div className="ef-practice-work-actions">
            <button type="button" disabled={busy} onClick={()=>setPicker("create")}>新建工作流并关联</button>
            <button type="button" disabled={busy} onClick={()=>setPicker("pick")}>从我的作品选择</button>
          </div>}
        </div>}
        <p>至少填写一项，共限 12000 字。草稿仅保留在当前标签页，请勿提交密码或私密链接。</p>
        <SelectedInputs selected={linked.selected}/>
        {!!linked.submission.missing.length && <p role="status">提交前请选择必需的成果 · {linked.submission.missing.map(link=>link.input).join("、")}</p>}
        <button ref={submitButton} className="cw-primary" disabled={busy || !linked.actions.canSubmit || response?.kind!=="answer" || response.text.length>12000}>提交回答</button>
      </form>)}
    {editable && picker==="pick" && <PracticeDialog label="从我的作品选择" close={()=>setPicker(undefined)}>
      <AnswerWorkPicker embedded title={task.title} choose={choose} close={()=>setPicker(undefined)}/>
    </PracticeDialog>}
    {editable && picker==="create" && <CreateAnswerWork close={()=>setPicker(undefined)} choose={choose} fail={setError}/>}
    {preview && editable && <PracticeConfirmDialog native title="确认提交这份回答给教师批阅？"
      kicker={task.title+" · 题面 v"+d.revision} cancelLabel="返回修改" confirmLabel="确认提交" busy={busy}
      confirmDisabled={!linked.actions.canSubmit} onCancel={()=>{setPreview(undefined);cancelSubmit();}} onConfirm={()=>void act(()=>submit(preview))}>
      <p className="cw-answer-text">{preview.answer.text}</p>
      <LinkedWorkDetails work={preview.answer.linkedWork} preview/>
      <SelectedInputs selected={linked.selected}/>
      {error && <p role="alert">{error}</p>}
    </PracticeConfirmDialog>}
    {error && !preview && <p role="alert">{error}</p>}
    {!!d.history.length && <h2>提交记录</h2>}
    {d.history.map((item,index)=><section className="cw-card" key={item.id}>
      <Link to={receiptUrl(d.id,item.id)} state={{fromReceiptButton:true}}>
        第 {d.history.length-index} 次 · {new Date(item.created_at).toLocaleString()} · {item.withdrawn_at ? "已撤回" : statusText(item.status)} · 查看提交
      </Link>
      {editable && d.started && <button disabled={busy} onClick={()=>void act(()=>restore(item.id))}>载入回答</button>}
      {deliveryActions(d).canWithdraw(item) && <button disabled={busy}
        onClick={()=>setWithdrawId(item.id)}>撤回提交</button>}
    </section>)}
    {withdrawal && <PracticeConfirmDialog native
      {...practiceWithdrawConfirmation(d.history.length-d.history.indexOf(withdrawal))}
      busy={busy} cancelLabel="保留提交" confirmLabel="确认撤回"
      onCancel={()=>setWithdrawId(undefined)}
      onConfirm={()=>void act(async()=>{
        await withdrawDelivery(d,withdrawal.id);
        setWithdrawId(undefined);
      })}>
      <p>{task.title} · 题面 v{d.revision} · {new Date(withdrawal.created_at).toLocaleString()}</p>
      {error && <p role="alert">{error}</p>}
    </PracticeConfirmDialog>}
  </article></main>;
}
