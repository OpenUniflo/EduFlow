import {useGradeDraft,ReviewCriteria,ReviewSave} from "../review/ReviewControls";

import { useState, type FormEvent } from "react";
import { apiRequest } from "@/shared/api/apiClient";
import type { AssignmentSubmissionReview } from "@/features/learning/state/ApiLearnerStateService";

export function PersonalGoalReview({ submission, onSaved,actor }: {actor:string; submission: AssignmentSubmissionReview; onSaved(): Promise<void> }) {
  const form=useGradeDraft(actor,"platform:"+submission.attemptId);
  const decision=form.decision(submission.criteria);
  const grading=submission.status==="submitted";
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy||submission.readOnlyReason||!submission.attemptId||
      !submission.resultId || (grading?(!submission.review?.canGrade || !decision):!submission.review?.canSupplement))return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      const proofs=submission.standards?.flatMap(standard=>{
        const location=String(fields.get("proof-"+standard.id)??"").trim();
        return location?[{id:standard.id,version:standard.version,location}]:[];
      })??[];
      if(!grading && !proofs.length)throw Error("请至少填写一项证明位置。");
      const payload={
        action:grading?"review-personal-goal":"supplement-work-proofs",
        resultId:submission.resultId,attemptId:submission.attemptId,courseRevision:submission.courseRevision??null,
        proofs,...(grading?{judgments:decision?.judgments}:{}),
      };
      await apiRequest("/api/learning",{
        method:"POST",body:JSON.stringify({...payload,requestId:form.requestId(payload)}),
      });
      form.clear();
      await onSaved();
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "评价未保存，请重试。");
    } finally {
      setBusy(false);
    }
  }
  return <form className="ef-personal-goal ef-teach-rubric" onSubmit={(event) => void submit(event)}>
    {submission.status==="submitted"&&<ReviewCriteria required form={form} criteria={submission.criteria?.map(c=>c.rubric)??[]}/>}
    {submission.standards?.length ? <details><summary>作品还独立证明了哪些学习标准？</summary>
      <p>填写冻结作品中的具体位置。留空的标准继续待证。</p>
      {submission.standards.map(standard => <label key={standard.id}>{standard.title}
        <textarea name={"proof-"+standard.id} maxLength={2000} placeholder="例如输出字段、测试结果或引用位置" />
      </label>)}</details> : null}
    {saved && <p role="status">已保存，可在学习者的路线中查看有效证明。</p>}
    {error ? <p role="alert">{error}</p> : null}
    {grading?<ReviewSave platform busy={busy} decision={decision} disabled={!submission.resultId}/>:
      <button className="ef-ui-btn ef-ui-btn--primary" disabled={busy || !submission.resultId}>{busy?"保存中…":"补充标准证明"}</button>}
  </form>;
}
