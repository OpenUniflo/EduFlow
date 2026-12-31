import {reviewSaveError,useGradeDraft,ReviewCriteria,ReviewRecord,ReviewFeedback,ReviewSave} from "../review/ReviewControls";
import {reviewStatusLabel} from "../review/reviewQueue";
import {AdvicePanel} from "@/features/workflow/editor/v2/AdvicePanel";
import {TrialContext} from "./trialContext";
import { useContext, useRef, useLayoutEffect, useState } from "react";
import { classRequest, statusText } from "./client";
import type { ClassSubmission } from "./SubmittedWorkflow";

type Props = { embedded?:boolean; entry: ClassSubmission; actor: string; onSaved(entry: ClassSubmission): void };

export function SubmissionGrade({entry, actor, onSaved, embedded}: Props) {
  const {submission, task} = entry;
  const trace=useContext(TrialContext);
  const trial=trace?.finishedAt && trace.runId !== "trial-pending" ? trace : undefined;
  const definition=submission.artifact?.pack.root.definition??submission.runs[0]?.document?.definition;
  const form=useGradeDraft(actor,submission.id);
  const {draft,setDraft}=form;
  const {feedback}=draft;
  const decision=form.decision(task.acceptanceCriteria?.map(rubric=>({rubric})));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending=useRef(false);
  const problem=useRef<HTMLParagraphElement>(null);
  useLayoutEffect(()=>{
    if(error && !busy)problem.current?.focus();
  },[error,busy]);
  async function review() {
    if(!decision || pending.current || busy || submission.status!=="submitted" || !entry.review?.canGrade || !entry.releaseId || !feedback.trim())return;
    pending.current=true;
    setBusy(true);
    setError("");
    try {
      const payload={releaseId:entry.releaseId,feedback:feedback.trim(),judgments:decision.judgments};
      const {receipt} = await classRequest<{receipt: Pick<typeof submission, "id" | "status" | "feedback">}>(
        "review", {id:submission.id}, {...payload,requestId:form.requestId(payload)},
      );
      if(receipt.id!==submission.id || receipt.status!==decision.status)throw Error("保存结果与本次批阅不一致，请重新核对。");
      form.clear();
      onSaved({
        ...entry, submission:{...submission, ...receipt},
        versions:entry.versions.map(v => v.id === receipt.id ? {...v, status:receipt.status} : v),
      });
    } catch (e) {
      setError(reviewSaveError(e));
    } finally {
      pending.current=false;
      setBusy(false);
    }
  }

  const record=embedded ? null : <details><summary>查看原题面与批阅状态</summary><ReviewRecord review={entry.review} title={task.title} version={entry.revision}
    submittedAt={submission.created_at} criteria={task.acceptanceCriteria}>
    <p>{task.description}</p>{task.requirements?.map((r,i)=><p key={i}>{r}</p>)}<p>{task.expectedOutput}</p>
  </ReviewRecord></details>;
  if(entry.readOnly || !entry.review?.canGrade || !entry.releaseId || !task.acceptanceCriteria?.length)
    return <div className="cw-grade-form">{record}
      {embedded ? submission.feedback && <p className="cw-feedback-text">教师总评 · {submission.feedback}</p> :
        <p>{reviewStatusLabel(submission.status,entry.review,statusText(submission.status))} · {submission.feedback}</p>}
      <ReviewFeedback feedback={{criterionReview:submission.criterionReview}}/>
    </div>;
  return <div className={embedded ? "cw-grade-form cw-card" : "cw-grade-form"}>
    {record}
    <fieldset disabled={busy} className="cw-rubric-fields"><legend>分项批阅</legend>
    <ReviewCriteria required requireFeedback criteria={task.acceptanceCriteria} form={form} editable={submission.status==="submitted"}/>
    {submission.status === "submitted" ? <>
      {definition && !submission.withdrawn_at && <AdvicePanel
        identity={"teacher:"+submission.id+":"+(trial?.runId??"design")}
        definition={definition} steps={trial?.steps??[]} status={trial?"success":"submitted"}
        output={trial?.output} requirements={[task.description,task.expectedOutput,...task.requirements,...task.acceptanceCriteria]}
        adopt={text=>setDraft(p=>({...p,feedback:[p.feedback,text].filter(Boolean).join("\n")}))}/>}

      <label>教师总评（必填）<textarea id={form.fieldId+"-feedback"} required maxLength={5000} value={feedback} onChange={e => setDraft({...draft, feedback:e.target.value})} rows={3}/></label>
      {error && <p ref={problem} tabIndex={-1} role="alert">{error}</p>}
      <footer>
        <ReviewSave busy={busy} disabled={!feedback.trim()} decision={decision} onClick={()=>void review()}/>
      </footer>
    </> : <p>{reviewStatusLabel(submission.status,entry.review,statusText(submission.status))} · {submission.feedback}</p>}
    </fieldset>
  </div>;
}
