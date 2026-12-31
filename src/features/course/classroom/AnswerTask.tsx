import { ReviewFeedback } from "../review/ReviewControls";
import { inputName, missingQuotedText } from "./outputPresentation";
import { AnswerFields } from "./AnswerFields";
import {PracticeBlock} from "../practice/PracticeGapLinks";
import {deliveryActions,withdrawDelivery,startDelivery,submitDelivery} from "./practiceCommands";
import {usePracticeInputs} from "./usePracticeInputs";
import {AnswerReferenceAlerts, PracticeOutputs, SelectedInputs} from "./PracticeOutputs";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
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
import { PracticeLocation, TaskAccessContext, TaskRound } from "./TaskRound";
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
  const answerForm=useRef<HTMLFormElement>(null);
  const outputs=useRef<HTMLDivElement>(null);
  const history=useRef<HTMLElement>(null);
  const [emptyAttempt,setEmptyAttempt]=useState(false);
  const [replaceDraft,setReplaceDraft]=useState<Draft>();
  const checking=useContext(TaskAccessContext);
  const focusAfter=useRef<"answer"|"receipt"|null>(null);
  function reveal(target?:HTMLElement|null){
    target?.focus({preventScroll:true});
    target?.scrollIntoView?.({block:"center"});
  }
  function focusAnswer(){reveal(answerForm.current?.querySelector<HTMLTextAreaElement>("textarea[data-local-answer]"));}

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
  const text=response?.kind==="answer" ? response.text : "";
  const overflow=text.length-12000;
  const invalid=missingQuotedText(linked.selected,text);
  const ready=linked.actions.canSubmit && !!text && overflow<=0 && !invalid.length;
  useLayoutEffect(()=>{
    if(checking || busy || replaceDraft)return;
    if(focusAfter.current==="answer" && answerForm.current){
      focusAfter.current=null;
      focusAnswer();
    }else if(focusAfter.current==="receipt" && !editable && history.current){
      focusAfter.current=null;
      reveal(history.current);
    }
  },[checking,busy,editable,d.started,d.latest,replaceDraft]);
  function edit(value:Partial<Draft>) {
    const next = {...draft,...value};
    setPreview(undefined);
    setDraft(next);
    if(next.note.trim() || next.link.trim() || next.linkedWork)setEmptyAttempt(false);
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
    if (!ready || response?.kind!=="answer") return;
    assertSubmissionSafe(response);
    await linked.verify();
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
    focusAfter.current="receipt";
    edit({note:"",link:"",linkedWork:undefined});
  }
  async function restore(id:string) {
    const {submission,historyOnly} = await classRequest<ClassSubmission>("own-submission",{id,delivery:d.id});
    if (historyOnly) throw Error("本次提交仅可作为历史记录查看。");
    if (submission.delivery_id!==d.id || !submission.response) throw Error("无法读取原回答。");
    const {note,link,linkedWork} = draftFromPracticeResult(submission.response);
    if (draft.note || draft.link || draft.linkedWork) setReplaceDraft({note,link,linkedWork});
    else {
      focusAfter.current="answer";
      edit({note,link,linkedWork});
    }
  }

  const receipts=!!d.history.length && <section className="cw-answer-history" ref={history} tabIndex={-1} aria-label="提交记录">
    <h2>提交记录</h2>
    {d.history.map((item,index)=><section className="cw-card" key={item.id}>
      <Link to={receiptUrl(d.id,item.id)} state={{fromReceiptButton:true}}>
        第 {d.history.length-index} 次 · {new Date(item.created_at).toLocaleString()}{item.id===latest?.id ? "" : " · "+(item.withdrawn_at ? "已撤回" : statusText(item.status))} · 打开回执
      </Link>
      {editable && d.started && <button disabled={busy} onClick={()=>void act(()=>restore(item.id))}>载入回答</button>}
      {deliveryActions(d).canWithdraw(item) && <button disabled={busy}
        onClick={()=>setWithdrawId(item.id)}>撤回提交</button>}
    </section>)}
  </section>;
  return <main className="cw-page"><article className="cw-answer">
    <PracticeLocation delivery={d} close={close}/>
    <TaskRound delivery={d} hideStatus={!!latest}/>
    <h1>{task.title}</h1>
    <PracticeBlock delivery={d}/>
    {latest && <section className="cw-card cw-answer-result" aria-label="当前回执">
      <h2>{statusText(latest.status)}</h2>
      {latest.feedback && <p className="cw-answer-text">教师评语 · {latest.feedback}</p>}
      <ReviewFeedback feedback={{criterionReview:latest.criterionReview}}/>
      {editable && d.started && latest.status==="needs_revision" && <>
        <button className="cw-primary" disabled={busy} onClick={()=>void act(()=>restore(latest.id))}>载入上次回答并修改</button>
        <p>本次修改只影响新草稿，已交版本及其引用保留在原回执。</p>
      </>}
    </section>}
    {!editable && receipts}
    <section className="cw-card"><TaskBrief task={task} sources={d.outputSources}/></section>
    {editable && (!d.started
      ? <button className="cw-primary" disabled={busy} onClick={()=>void act(async()=>{
          await startDelivery(d);
          focusAfter.current="answer";
        })}>开始作答</button>
      : <form ref={answerForm} className="cw-card" onSubmit={event=>{event.preventDefault();void act(submit);}}>
        <h2>我的回答</h2>
        <AnswerFields draft={draft} busy={busy} edit={edit}/>
        {emptyAttempt && !text && <p role="alert">请先填写回答或作品链接，再预览保存。</p>}
        <p role={overflow>0?"alert":undefined} className="cw-answer-length">{text.length} / 12000 字{overflow>0 && "，超出 "+overflow+" 字"}。按提交内容计数，包含换行、链接前缀「链接：」和关联作品说明。</p>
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
        <p>至少填写一项。草稿仅保留在当前标签页，请勿提交密码或私密链接。</p>
        <AnswerReferenceAlerts missing={invalid} sources={d.outputSources} append={value=>{
          edit({note:[draft.note,value].filter(Boolean).join("\n")});
          focusAnswer();
        }}/>
        <SelectedInputs task={task} sources={d.outputSources} selected={linked.selected}/>
        {!!linked.submission.missing.length && <p role="status">提交前请选择必需的成果 · {linked.submission.missing.map(link=>inputName(link.input,task)).join("、")}</p>}
        {!!task.outputContract?.references.length && <button type="button" onClick={()=>reveal(outputs.current?.querySelector(".cw-practice-outputs"))}>选择或核对引用</button>}
        <button ref={submitButton} className="cw-primary" disabled={busy || !ready}>{latest?.status==="needs_revision"?"重新提交回答":"提交回答"}</button>
      </form>)}
    <div ref={outputs}>
    <PracticeOutputs onMissingAnswer={editable && d.started ? ()=>{setEmptyAttempt(true);focusAnswer();}:undefined}
      owner={owner} d={d} linked={linked} onSelect={editable && d.started && !busy && !preview ? (input,item,body)=>{
      if(body.type!=="text") throw Error("请选择文字成果。");
      linked.select(input,item,body);
      focusAnswer();
      const value=String(body.value);
      edit({link:draft.link,note:draft.note.includes(value) ? draft.note : [draft.note,value].filter(Boolean).join("\n")});
    } : undefined} answer={text || undefined}/>
    </div>
    {replaceDraft && editable && <PracticeConfirmDialog native title="替换当前草稿？" kicker={task.title}
      cancelLabel="保留当前草稿" confirmLabel="载入所选回答" onCancel={()=>setReplaceDraft(undefined)}
      onConfirm={()=>{focusAfter.current="answer";edit(replaceDraft);setReplaceDraft(undefined);}}>
      <p>将替换尚未提交的文字、链接和关联作品。原回执不会改变，请重新核对引用。</p>
    </PracticeConfirmDialog>}
    {editable && picker==="pick" && <PracticeDialog label="从我的作品选择" close={()=>setPicker(undefined)}>
      <AnswerWorkPicker embedded title={task.title} choose={choose} close={()=>setPicker(undefined)}/>
    </PracticeDialog>}
    {editable && picker==="create" && <CreateAnswerWork close={()=>setPicker(undefined)} choose={choose} fail={setError}/>}
    {preview && editable && <PracticeConfirmDialog native title="确认提交这份回答给教师批阅？"
      kicker={[d.className,d.roundNumber && "第 "+d.roundNumber+" 轮",task.title,"题面 v"+d.revision].filter(Boolean).join(" · ")} cancelLabel="返回修改" confirmLabel="确认提交" busy={busy}
      confirmDisabled={!ready} onCancel={()=>{setPreview(undefined);cancelSubmit();}} onConfirm={()=>void act(()=>submit(preview))}>
      <p className="cw-answer-text">{preview.answer.text}</p>
      <LinkedWorkDetails work={preview.answer.linkedWork} preview/>
      <SelectedInputs task={task} sources={d.outputSources} selected={linked.selected}/>
      {error && <p role="alert">{error}</p>}
    </PracticeConfirmDialog>}
    {error && !preview && <p role="alert">{error}</p>}
    {editable && receipts}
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
