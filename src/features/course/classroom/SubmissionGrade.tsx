import {AdvicePanel} from "@/features/workflow/editor/v2/AdvicePanel";
import {TrialContext} from "./trialContext";
import { useContext, useEffect, useState } from "react";
import { classRequest, statusText } from "./client";
import type { ClassSubmission } from "./SubmittedWorkflow";

type Judgment = { result: string; note: string };
type GradeDraft = { feedback: string; judgments: Record<number, Judgment> };
type Props = { entry: ClassSubmission; actor: string; onSaved(entry: ClassSubmission): void };

export function SubmissionGrade({entry, actor, onSaved}: Props) {
  const {submission, task} = entry;
  const trace=useContext(TrialContext);
  const trial=trace?.finishedAt && trace.runId !== "trial-pending" ? trace : undefined;
  const definition=submission.artifact?.pack.root.definition??submission.runs[0]?.document?.definition;
  const draftKey = "eduflow-review:" + actor + ":" + submission.id;
  const [draft, setDraft] = useState<GradeDraft>(() => {
    try {
      const stored = sessionStorage.getItem(draftKey);
      if (stored) return JSON.parse(stored);
    } catch { /* The form also works without tab storage. */ }
    return {feedback:"", judgments:{}};
  });
  const {feedback, judgments} = draft;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    try {
      if (feedback || Object.keys(judgments).length) sessionStorage.setItem(draftKey, JSON.stringify(draft));
      else sessionStorage.removeItem(draftKey);
    } catch { /* Retain the draft in memory. */ }
  }, [draft, draftKey, feedback, judgments]);

  function updateJudgment(index: number, changes: Partial<Judgment>) {
    setDraft(previous => ({
      ...previous,
      judgments: {
        ...previous.judgments,
        [index]: {...(previous.judgments[index] ?? {result:"", note:""}), ...changes},
      },
    }));
  }

  async function review(status: "accepted" | "needs_revision") {
    setBusy(true);
    setError("");
    try {
      const criteria = Object.entries(judgments).filter(([, item]) => item.result)
        .map(([id, item]) => ({index:Number(id), ...item}));
      const {receipt} = await classRequest<{receipt: Pick<typeof submission, "id" | "status" | "feedback">}>(
        "review", {id:submission.id}, {status, feedback, criteria},
      );
      setDraft({feedback:"", judgments:{}});
      onSaved({
        ...entry, submission:{...submission, ...receipt},
        versions:entry.versions.map(v => v.id === receipt.id ? {...v, status:receipt.status} : v),
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="cw-grade-form">
    {error && <p role="alert">{error}</p>}
    <ul>{task.acceptanceCriteria.map((criterion, index) =>
      <li key={index}>
        {criterion}
        {submission.status === "submitted" && <div className="cw-criterion">
          <label>判断<select value={judgments[index]?.result ?? ""} onChange={e => updateJudgment(index, {result:e.target.value})}>
            <option value="">未评</option><option>达到</option><option>需修改</option>
          </select></label>
          <label>依据<input value={judgments[index]?.note ?? ""} onChange={e => updateJudgment(index, {note:e.target.value})}/></label>
        </div>}
      </li>
    )}</ul>
    {submission.status === "submitted" ? <>
      {definition && !submission.withdrawn_at && <AdvicePanel
        identity={"teacher:"+submission.id+":"+(trial?.runId??"design")}
        definition={definition} steps={trial?.steps??[]} status={trial?"success":"submitted"}
        output={trial?.output} requirements={[task.description,task.expectedOutput,...task.requirements,...task.acceptanceCriteria]}
        adopt={text=>setDraft(p=>({...p,feedback:[p.feedback,text].filter(Boolean).join("\n")}))}/>}

      <label>教师评语<textarea value={feedback} onChange={e => setDraft({...draft, feedback:e.target.value})} rows={3}/></label>
      <footer>
        <button disabled={busy || !feedback.trim()} onClick={() => void review("needs_revision")}>退回修改</button>
        <button className="cw-primary" disabled={busy || !feedback.trim()} onClick={() => void review("accepted")}>通过作业</button>
      </footer>
    </> : <p>{statusText(submission.status)} · {submission.feedback}</p>}
  </div>;
}
