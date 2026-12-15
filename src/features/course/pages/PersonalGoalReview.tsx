
import { useState, type FormEvent } from "react";
import { apiRequest } from "@/shared/api/apiClient";
import type { AssignmentSubmissionReview } from "@/features/learning/state/ApiLearnerStateService";

export function PersonalGoalReview({ submission, onSaved }: { submission: AssignmentSubmissionReview; onSaved(): Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      await apiRequest("/api/learning", {
        method: "POST",
        body: JSON.stringify({
          action: submission.status === "submitted" ? "review-personal-goal" : "supplement-work-proofs", resultId:submission.resultId, attemptId: submission.attemptId,
          proofs: submission.standards?.flatMap(standard => {
            const location = String(fields.get("proof-"+standard.id) ?? "").trim();
            return location ? [{id:standard.id,version:standard.version,location}] : [];
          }),
          judgments: submission.criteria?.map((criterion) => ({
            rubric: criterion.rubric,
            criterionId: criterion.criterionId,
            version: criterion.version,
            passed: fields.get(`outcome-${criterion.rubric}`) === "passed",
            evidence: fields.get(`evidence-${criterion.rubric}`),
          })),
        }),
      });
      await onSaved();
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "评价未保存，请重试。");
    } finally {
      setBusy(false);
    }
  }
  return <form className="ef-personal-goal ef-teach-rubric" onSubmit={(event) => void submit(event)}>
    {submission.status === "submitted" && submission.criteria?.map((criterion) => <fieldset key={criterion.rubric}>
      <legend>{criterion.rubric}</legend>
      <label>判定
        <select name={`outcome-${criterion.rubric}`} aria-label={`${criterion.rubric}判定`} required defaultValue="">
          <option value="">选择判定</option><option value="passed">独立证明</option><option value="failed">待补</option>
        </select>
      </label>
      <label>作品位置或待补原因
        <textarea name={`evidence-${criterion.rubric}`} maxLength={2000} required />
      </label>
    </fieldset>)}
    {submission.standards?.length ? <details><summary>作品还独立证明了哪些学习标准？</summary>
      <p>填写冻结作品中的具体位置。留空的标准继续待证。</p>
      {submission.standards.map(standard => <label key={standard.id}>{standard.title}
        <textarea name={"proof-"+standard.id} maxLength={2000} placeholder="例如输出字段、测试结果或引用位置" />
      </label>)}</details> : null}
    {saved && <p role="status">已保存，可在学习者的路线中查看有效证明。</p>}
    {error ? <p role="alert">{error}</p> : null}
    <button className="ef-ui-btn ef-ui-btn--primary" disabled={busy}>{busy ? "保存中…" : submission.status === "submitted" ? "保存分项评价" : "补充标准证明"}</button>
  </form>;
}
