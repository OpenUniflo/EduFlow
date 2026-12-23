import {useGradeDraft,ReviewCriteria} from "../review/ReviewControls";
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

  if(entry.readOnly && submission.status==="submitted")return <p>历史提交仅供查阅。{submission.feedback}</p>;
  if(!task.acceptanceCriteria?.length)return <p>缺少原验收标准，暂时只能查看。{submission.feedback}</p>;
  return <div className="cw-grade-form">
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
