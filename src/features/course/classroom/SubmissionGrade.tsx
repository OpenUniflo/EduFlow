import {useGradeDraft,ReviewCriteria,ReviewRecord} from "../review/ReviewControls";
import {AdvicePanel} from "@/features/workflow/editor/v2/AdvicePanel";
import {TrialContext} from "./trialContext";
import { useContext, useState } from "react";
import { classRequest, statusText } from "./client";
import type { ClassSubmission } from "./SubmittedWorkflow";

type Props = { entry: ClassSubmission; actor: string; onSaved(entry: ClassSubmission): void };

export function SubmissionGrade({entry, actor, onSaved}: Props) {
  const {submission, task} = entry;
  const trace=useContext(TrialContext);
  const trial=trace?.finishedAt && trace.runId !== "trial-pending" ? trace : undefined;
  const definition=submission.artifact?.pack.root.definition??submission.runs[0]?.document?.definition;
  const form=useGradeDraft(actor,submission.id);
  const {draft,setDraft}=form;
  const {feedback,judgments}=draft;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function review(status: "accepted" | "needs_revision") {
    setBusy(true);
    setError("");
    try {
      const criteria = Object.entries(judgments).filter(([, item]) => item.result)
        .map(([id, item]) => ({index:Number(id), ...item}));
      const {receipt} = await classRequest<{receipt: Pick<typeof submission, "id" | "status" | "feedback">}>(
        "review", {id:submission.id}, {status, feedback, criteria},
      );
      form.clear();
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

  const record=<ReviewRecord review={entry.review} title={task.title} version={entry.revision}
    submittedAt={submission.created_at} criteria={task.acceptanceCriteria}>
    <p>{task.description}</p>{task.requirements?.map((r,i)=><p key={i}>{r}</p>)}<p>{task.expectedOutput}</p>
  </ReviewRecord>;
  if(entry.readOnly || !entry.review?.canGrade || !task.acceptanceCriteria?.length)
    return <div className="cw-grade-form">{record}<p>{statusText(submission.status)} · {submission.feedback}</p></div>;
  return <div className="cw-grade-form">
    {record}
    {error && <p role="alert">{error}</p>}
    <ReviewCriteria criteria={task.acceptanceCriteria} form={form} editable={submission.status==="submitted"}/>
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
