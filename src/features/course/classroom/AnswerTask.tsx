import {inputOrigin} from "../learningPoints/outputContract";
import {PracticeBlock} from "../practice/PracticeGapLinks";
import {deliveryActions,withdrawDelivery,startDelivery,submitDelivery} from "./practiceCommands";
import {usePracticeInputs} from "./usePracticeInputs";
import {PracticeOutputs, SelectedInputs} from "./PracticeOutputs";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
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

function WorkDialog({label,close,children}:{label:string;close():void;children:ReactNode}) {
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=dialog.current!;
    element.showModal();
    return ()=>element.close();
  },[]);
  return createPortal(<dialog ref={dialog} className="cw-card cw-example-dialog" aria-label={label}
    onCancel={event=>{event.preventDefault();close();}}>
    {children}
  </dialog>,document.body);
}

export function AnswerTask({d,owner,close}:{d:PracticeDelivery;owner:string;close():void}) {
  const key = JSON.stringify(["class-answer",owner,d.id,d.releaseId]);
  const [draft,setDraft] = useState(() => readDraft(key));
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const pending = useRef(false);
  const live=useRef(false);
  useEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  const [picker,setPicker]=useState<"pick"|"create">();
  const [preview,setPreview]=useState<Answer>();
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
  async function submit(confirmed?:Answer) {
    if (!linked.actions.canSubmit || response?.kind!=="answer") return;
    assertSubmissionSafe(response);
    await linked.verify();
    if(Object.values(linked.selected).some(v=>!response.text.includes(String(v.body.value)))) throw Error("回答中缺少所选成果，请重新载入或取消引用。");
    const references=Object.entries(linked.selected).map(([field,item])=>
      field+" · "+inputOrigin(item.version)+" · v"+item.version.version);
    if(!live.current)return;
    let answer=response;
    if(draft.linkedWork){
      if(!coursePreviewEnabled)throw Error("请回到原课程核对作品版本。");
      const linkedWork=await freezeAnswerWork({owner,task,deliveryId:d.id,releaseId:d.releaseId,inputs:linked.inputs},response.text,draft.linkedWork);
      if(!live.current)return;
      answer={...response,linkedWork};
      assertSubmissionSafe(answer);
      if(!confirmed){setPreview(answer);return;}
      assertPreviewUnchanged(confirmed,answer);
    }else if (!window.confirm(["确认提交这份回答给教师批阅？",response.text,...references].join("\n\n"))) return;
    await submitDelivery(owner,d,{version:2,response:answer},linked.inputs);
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
    <p>{d.className} · 题面 v{d.revision} · {statusText(latest?.status,d.started)}</p>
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
        <label>文字说明<textarea rows={7} disabled={busy} maxLength={12000} value={draft.note}
          onChange={e=>edit({note:e.target.value,link:draft.link})}/></label>
        <label>作品链接（可选）<input type="url" placeholder="https://" disabled={busy} value={draft.link}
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
        <button className="cw-primary" disabled={busy || !linked.actions.canSubmit || response?.kind!=="answer" || response.text.length>12000}>提交回答</button>
      </form>)}
    {editable && picker==="pick" && <WorkDialog label="从我的作品选择" close={()=>setPicker(undefined)}>
      <AnswerWorkPicker embedded title={task.title} choose={choose} close={()=>setPicker(undefined)}/>
    </WorkDialog>}
    {editable && picker==="create" && <CreateAnswerWork close={()=>setPicker(undefined)} choose={choose} fail={setError}/>}
    {preview && editable && <WorkDialog label="确认提交回答" close={()=>{if(!busy)setPreview(undefined);}}>
      <section>
        <h2>确认提交这份回答给教师批阅？</h2>
        <p className="cw-answer-text">{preview.text}</p>
        <LinkedWorkDetails work={preview.linkedWork} preview/>
        <SelectedInputs selected={linked.selected}/>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button disabled={busy} onClick={()=>setPreview(undefined)}>返回修改</button>
          <button className="cw-primary" disabled={busy || !linked.actions.canSubmit} onClick={()=>void act(()=>submit(preview))}>确认提交</button>
        </footer>
      </section>
    </WorkDialog>}
    {error && !preview && <p role="alert">{error}</p>}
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
