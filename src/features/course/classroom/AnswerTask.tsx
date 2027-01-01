import { ReviewFeedback } from "../review/ReviewControls";
import { missingQuotedText } from "./outputPresentation";
import { AnswerFields } from "./AnswerFields";
import {PracticeBlock} from "../practice/PracticeGapLinks";
import {deliveryActions,withdrawDelivery,startDelivery,submitDelivery} from "./practiceCommands";
import {usePracticeInputs} from "./usePracticeInputs";
import {AnswerReferenceAlerts, PracticeOutputs, SelectedInputs, type SaveWithAnswer, type SavedAnswer} from "./PracticeOutputs";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {PracticeDialog,PracticeConfirmDialog,useSubmitConfirmation} from "../practice/PracticeConfirmDialog";
import { parsePracticeDraft } from "../practice/practiceDraftStorage";
import { SubmissionHistory, SubmissionStatus } from "./SubmissionHistory";
import { assertSubmissionSafe } from "@/shared/learning/submissionPrivacy";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import type { AssignmentResponse } from "@/shared/learning/assignmentAttempt";
import { AnswerWorkPicker,CreateAnswerWork } from "../practice/AnswerWorkPicker";
import { LinkedWorkDetails } from "../practice/LinkedWorkDetails";
import { freezeAnswerWork } from "../practice/answerSelection";
import type {WorkSelection} from "../practice/linkedAnswer";
import { assertPreviewUnchanged } from "../practice/practiceCommand";
import { BookOpen, NotebookText, Send, PenLine, FolderOpen, Plus } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { isLearnerFacingExpectedOutput, workFields, buildPracticeResponse, draftFromPracticeResult, practiceWithdrawConfirmation } from "../practice/practiceModel";
import { classRequest, statusText } from "./client";
import type { PracticeDelivery } from "./model";
import { TaskBrief } from "./PublishPanel";
import { PracticeLocation, RoundContext, TaskAccessContext, TaskRound } from "./TaskRound";
import type { ClassSubmission } from "./SubmittedWorkflow";

type Draft = {note:string;link:string;linkedWork?:WorkSelection;saved?:SavedAnswer[]};
type Answer = Extract<AssignmentResponse,{kind:"answer"}>;
function readDraft(key:string):Draft {
  try {
    const value=JSON.parse(sessionStorage.getItem(key) ?? "null");
    const draft=parsePracticeDraft(value);
    if(draft)return {note:draft.note,link:draft.link,linkedWork:draft.linkedWork,
      saved:Array.isArray(value.saved)?value.saved.filter((row:SavedAnswer)=>typeof row?.id==="string" && typeof row.output==="string"):[]};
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
  const round=useContext(RoundContext);
  const [reading,setReading]=useState<"brief"|"saved">(round?.showMaterials?"saved":"brief");
  const [expanded,expand]=useState(false);
  function openSaved(){
    setReading("saved");
    requestAnimationFrame(()=>reveal(outputs.current?.querySelector(".cw-practice-outputs")));
  }
  const history=useRef<HTMLElement>(null);
  const [emptyAttempt,setEmptyAttempt]=useState(false);
  const [replaceDraft,setReplaceDraft]=useState<{value:Draft; attempt:number}>();
  const [restored,setRestored]=useState<number>();
  const checking=useContext(TaskAccessContext);
  // A newly started form cannot take input while either access check is
  // pending. Keep an existing editor mounted during background rechecks.
  const [opened,setOpened]=useState(false);
  const opening=!opened && (busy || checking);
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
  const [alsoSave,setAlsoSave]=useState(false);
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
    if(answerForm.current)setOpened(true);
    if(focusAfter.current==="answer" && answerForm.current){
      focusAfter.current=null;
      focusAnswer();
    }else if(focusAfter.current==="receipt" && !editable && history.current){
      focusAfter.current=null;
      reveal(history.current);
    }
  },[checking,busy,editable,d.started,d.latest,replaceDraft]);
  function edit(value:Partial<Draft>) {
    setRestored(undefined);
    const next = {...draft,saved:undefined,...value};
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
  async function submit(confirmed?:typeof preview,option?:SaveWithAnswer) {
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
      setAlsoSave(false);
      setSubmitTrigger(submitButton.current);
      setPreview(current);
      return;
    }
    assertPreviewUnchanged(confirmed,current);
    if(alsoSave){
      if(!option)throw Error("请先返回核对已存内容。");
      try {await option.save();}
      catch(error){
        setPreview(undefined);
        cancelSubmit();
        throw Error("尚未提交。请在已存内容中核对保存结果。"+(error instanceof Error?error.message:""));
      }
      if(!live.current)return;
    }
    try {
      await submitDelivery(owner,d,{version:2,response:answer},linked.inputs);
    } catch(error) {
      // A lost response can mean the server already accepted this answer.
      // Read the authorized delivery first. Only a new confirmation can send.
      setPreview(undefined);
      cancelSubmit();
      if (error instanceof TypeError) recheck?.();
      if(alsoSave)throw Error("个人版本已保存。请核对本次提交状态。"+(error instanceof Error?error.message:""));
      throw error;
    }
    setSubmitTrigger(null);
    focusAfter.current="receipt";
    edit({note:"",link:"",linkedWork:undefined});
  }
  function reuse(value:Draft,attempt:number){
    focusAfter.current="answer";
    edit(value);
    setRestored(attempt);
  }
  const latestDraft=useRef(draft);
  useLayoutEffect(()=>{latestDraft.current=draft;},[draft]);
  async function restore(id:string) {
    const index=d.history.findIndex(item=>item.id===id);
    if(index<0 || !editable || !d.started)return;
    const {submission,historyOnly} = await classRequest<ClassSubmission>("own-submission",{id,delivery:d.id});
    if(!live.current)return;
    if(historyOnly)throw Error("本次提交仅可作为历史记录查看。");
    if(submission.id!==id || submission.delivery_id!==d.id || !submission.response)throw Error("无法读取原回答。");
    const {note,link,linkedWork}=draftFromPracticeResult(submission.response);
    const value={note,link,linkedWork},attempt=d.history.length-index;
    const current=latestDraft.current;
    if(current.note || current.link || current.linkedWork)setReplaceDraft({value,attempt});
    else reuse(value,attempt);
  }

  const expected=isLearnerFacingExpectedOutput(task.expectedOutput)?task.expectedOutput?.trim():undefined;
  const hasReferences=!!task.outputContract?.references.length;
  function desk(panel?:ReactNode,save?:ReactNode,saving=false,prior?:ReactNode,option?:SaveWithAnswer) {
    const saved=!!panel && reading==="saved";
    return <div className="cw-desk">
      {preview && editable && <PracticeConfirmDialog native title="确认提交这份回答给教师批阅？"
        kicker={[d.className,d.roundNumber && "第 "+d.roundNumber+" 轮",task.title,"题面 v"+d.revision].filter(Boolean).join(" · ")} cancelLabel="返回修改" confirmLabel="确认提交" busy={busy}
        confirmDisabled={!ready} onCancel={()=>{setPreview(undefined);cancelSubmit();}} onConfirm={()=>void act(()=>submit(preview,option))}>
        <p className="cw-answer-text">{preview.answer.text}</p>
        <LinkedWorkDetails work={preview.answer.linkedWork} preview/>
        <SelectedInputs task={task} sources={d.outputSources} selected={linked.selected}/>
        {option && <label className="cw-also-save">
          <input type="checkbox" name="saveOutput" disabled={busy} checked={alsoSave} onChange={e=>setAlsoSave(e.target.checked)}/>
          同时将这份回答存为「{option.name}」，供后续任务使用
        </label>}
        {error && <p role="alert">{error}</p>}
      </PracticeConfirmDialog>}
      <section className="cw-reading">
        {panel ? <SegmentedControl sliding className="cw-desk-tabs" label="作答参考" value={reading}
          options={[
            {value:"brief",label:"任务说明",icon:<BookOpen size={16} aria-hidden/>},
            {value:"saved",label:hasReferences?"作答材料":"已存笔记",icon:<NotebookText size={16} aria-hidden/>},
          ]} onChange={setReading}/> : <h2>任务说明</h2>}
        <div hidden={saved}>
          <p className="cw-prompt">{task.description}</p>
          <Button variant="ghost" size="32" className="cw-reading-toggle" aria-expanded={expanded}
            onClick={()=>expand(!expanded)}>{expanded?"收起资料和自查项":"查看资料和自查项"}</Button>
          <div className="cw-reading-more" data-expanded={expanded}>
            <TaskBrief task={task} sources={d.outputSources} selfCheck/>
          </div>
        </div>
        <div hidden={!saved} ref={outputs}>{panel}</div>
      </section>
      {!editable ? <section className="cw-writing-side">
        <h2>{latest?.feedback || latest?.criterionReview?.length?"教师反馈":latest?"我的提交":"提交要求"}</h2>
        {!latest && expected && <p>{expected}</p>}
        {d.blocked && <PracticeBlock delivery={d} back={close}/>}
          {latest && <div className="cw-feedback-summary">
            <SubmissionStatus item={latest}/>
            {latest.feedback && <p className="cw-answer-text">{latest.feedback}</p>}
            <ReviewFeedback feedback={{criterionReview:latest.criterionReview}}/>
          </div>}
      </section> : !d.started || opening ? <section className="cw-writing-side cw-before-start">
        <PenLine size={28} aria-hidden/>
        <h2>我的回答</h2>
        <p>{expected ? "请提交"+expected : "填写文字或作品链接，交给教师批阅。"}</p>
        {prior}
        <Button variant="primary" disabled={saving} loading={busy || checking} onClick={()=>void act(async()=>{
          await startDelivery(d);
          focusAfter.current="answer";
        })}>开始作答</Button>
      </section> : <form ref={answerForm} className="cw-writing-side"
        onSubmit={event=>{
          event.preventDefault();
          if(!text){setEmptyAttempt(true);focusAnswer();return;}
          if(!saving)void act(submit);
        }}>
        {prior}
        <AnswerFields draft={draft} busy={busy} edit={edit} desk={{expected,workActions:coursePreviewEnabled && <>
          <Button variant="ghost" icon={<FolderOpen size={16} aria-hidden/>} onClick={()=>setPicker("pick")}>
            {draft.linkedWork?"更换关联作品":"从我的作品选择"}
          </Button>
          {!draft.linkedWork && <Button variant="ghost" icon={<Plus size={16} aria-hidden/>}
            onClick={()=>setPicker("create")}>新建工作流并关联</Button>}
        </>,counter:
          <span role={overflow>0?"alert":undefined} className="cw-answer-length"
            title="按提交内容计数，包含换行、链接前缀和关联作品说明。">
            {text.length.toLocaleString("zh-CN")} / 12,000 字符{overflow>0 && "，超出 "+overflow+" 字"}
          </span>}}/>
        {emptyAttempt && !text && <p role="alert">请先填写回答或作品链接。</p>}
        {coursePreviewEnabled && draft.linkedWork && <div className="ef-practice-linked-work">
          <strong>{draft.linkedWork.name} · v{draft.linkedWork.revision}</strong>
          <Button variant="ghost" disabled={busy} onClick={()=>setPicker("pick")}>更换</Button>
          <Button variant="ghost" disabled={busy} onClick={()=>choose()}>取消关联</Button>
        </div>}
        <AnswerReferenceAlerts missing={invalid} sources={d.outputSources} append={value=>{
          edit({note:[draft.note,value].filter(Boolean).join("\n")});
          focusAnswer();
        }}/>
        <div className="cw-desk-actions">
          {save}
          <Button ref={submitButton} type="submit" variant="primary" icon={<Send size={16} aria-hidden/>}
            className="cw-primary" loading={busy && !preview} disabled={busy || saving || !ready}>
            {latest?.status==="needs_revision"?"预览并重新提交":"预览并提交"}
          </Button>
        </div>
      </form>}
    </div>;
  }
  return <main className="cw-page cw-answer-page"><article className="cw-answer">
    <PracticeLocation delivery={d} close={close}/>
    <div className="cw-desk-heading">
      <h1>{task.title}</h1>
      <TaskRound compact delivery={d} hideStatus={!!latest}/>
    </div>
    {editable && <PracticeBlock delivery={d} back={close}/>}
    {editable && latest && <section className="cw-card cw-answer-result" aria-label="当前提交">
      <h2>{statusText(latest.status)}</h2>
      {latest.feedback && <p className="cw-answer-text">教师评语 · {latest.feedback}</p>}
      <ReviewFeedback feedback={{criterionReview:latest.criterionReview}}/>
      {editable && d.started && latest.status==="needs_revision" && <>
        <button className="cw-primary" disabled={busy} onClick={()=>void act(()=>restore(latest.id))}>用上次回答修改</button>
        <p>本次修改只影响新草稿，已提交的内容保留在原提交记录中。</p>
      </>}
    </section>}
    {restored && <p role="status" className="cw-reused">已填入第 {restored} 次回答，尚未提交。</p>}
    <PracticeOutputs desk={{render:desk,open:openSaved,viewingMaterials:reading==='saved',busy,saved:draft.saved,returnAfterSave:round?.fromTask?close:undefined,
        remember:record=>edit({saved:[record,...(draft.saved??[]).filter(row=>row.output!==record.output)]}),
        validate:()=>answerForm.current?.reportValidity()??false}}
      onMissingAnswer={editable && d.started ? ()=>{setEmptyAttempt(true);focusAnswer();}:undefined}
      owner={owner} d={d} linked={linked} onSelect={editable && !busy && !preview ? (input,item,body)=>{
      if(body.type!=="text") throw Error("请选择文字成果。");
      if(!d.started)focusAfter.current="answer";
      linked.select(input,item,body);
      focusAnswer();
      const value=String(body.value);
      edit({link:draft.link,note:draft.note.includes(value) ? draft.note : [draft.note,value].filter(Boolean).join("\n")});
    } : undefined} answer={text || undefined}/>
    {replaceDraft && editable && <PracticeConfirmDialog native title="替换当前草稿？" kicker={task.title}
      cancelLabel="保留当前草稿" confirmLabel="替换草稿" onCancel={()=>setReplaceDraft(undefined)}
      onConfirm={()=>{reuse(replaceDraft.value,replaceDraft.attempt);setReplaceDraft(undefined);}}>
      <p>将用第 {replaceDraft.attempt} 次回答替换当前草稿的文字、链接和关联作品。历史记录不变，替换后仍需手动提交。</p>
      <div className="cw-draft-excerpt">{replaceDraft.value.note || replaceDraft.value.link || "关联作品"}</div>
    </PracticeConfirmDialog>}
    {editable && picker==="pick" && <PracticeDialog label="从我的作品选择" close={()=>setPicker(undefined)}>
      <AnswerWorkPicker embedded title={task.title} choose={choose} close={()=>setPicker(undefined)}/>
    </PracticeDialog>}
    {editable && picker==="create" && <CreateAnswerWork close={()=>setPicker(undefined)} choose={choose} fail={setError}/>}
    {error && !preview && <p role="alert">{error}</p>}
    <SubmissionHistory owner={owner} d={d} historyRef={history} busy={busy || checking}
      onReuse={id=>void act(()=>restore(id))} onWithdraw={setWithdrawId}/>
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
