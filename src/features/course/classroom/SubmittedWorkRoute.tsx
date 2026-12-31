import {practiceLifecycle,submittedRun} from "@/shared/learning/practiceLifecycle";
import {withdrawReceipt} from "./practiceCommands";
import { WithdrawalDialog } from "./WithdrawalDialog";
import { RoundContext } from "./TaskRound";
import { useContext, useState } from "react";
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { TaskBrief } from "./PublishPanel";
import { statusText, useClassData } from "./client";
import { SubmissionVersionSelect } from "./SubmissionVersionSelect";
import { receiptUrl, teacherSubmissionUrl, receiptTaskKey, submittedWorkUrl, type ClassReceiptSummary } from "./receiptLinks";
import { SubmittedInputs, SubmittedWorkflow, type ClassSubmission, type ClassReview } from "./SubmittedWorkflow";
import { SubmissionGrade } from "./SubmissionGrade";

type Props = {
  owner: string;
  submissionId: string;
  teacher?: boolean;
  expectedDelivery?: string;
};

export function LegacyTeacherSubmission({owner}: {owner:string}) {
  const {submissionId = ""} = useParams();
  return <SubmittedWorkRoute key={owner+submissionId} owner={owner} submissionId={submissionId} teacher/>;
}

/** Load the frozen work authorized for this actor before opening the ordinary work canvas. */
export function SubmittedWorkRoute({owner, submissionId, teacher = false, expectedDelivery}: Props) {
  const location = useLocation();
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const [graded, setGraded] = useState<ClassSubmission>();
  const [busy,setBusy]=useState(false);
  const [confirming,confirm]=useState(false);
  const [problem,setProblem]=useState("");
  const result = useClassData<ClassReview>(teacher ? "submission" : "own-submission", {id: submissionId}, 0, true, owner);
  const audit=result.data && "audit" in result.data ? result.data.audit : undefined;
  const entry = result.data && !("audit" in result.data)
    ? teacher && graded?.submission.id===submissionId ? graded : result.data : undefined;
  const receipts = useClassData<{receipts: ClassReceiptSummary[]}>("my-receipts", {}, 0, !teacher && !!entry, owner).data?.receipts;
  const current = receipts?.find(item => item.id === submissionId);
  const versions = current && receipts?.filter(item => receiptTaskKey(item) === receiptTaskKey(current));

  const context = teacher ? new URLSearchParams(query) : new URLSearchParams();
  for (const key of ["run", "submission", "review"]) context.delete(key);
  const fromCompare = teacher && context.has("left") && context.has("right");
  const origin = location.state?.receiptOrigin;
  const backLabel = teacher ? (fromCompare ? "返回对比" : "返回班级提交") : origin === "works" ? "返回作品" : origin === "records" || entry?.historyOnly ? "返回记录" : "返回任务";
  const delivery = expectedDelivery ?? entry?.submission.delivery_id;
  const round = useContext(RoundContext);
  function back(event?: React.MouseEvent) {
    if (round?.acceptBack && !round.acceptBack(event)) return;
    if (entry?.historyOnly) {
      if (origin === "records" || origin === "works") navigate(-1);
      else navigate("/records", {replace:true});
    } else if (teacher && location.state?.fromClassSubmission) {
      navigate(-1);
    } else if (teacher) {
      if (!context.has("group") && entry) context.set("group", entry.roundId);
      navigate((fromCompare ? "/teaching/compare?" : "/teaching/submissions?") + context, {replace:true});
    } else if (location.state?.fromReceiptButton || origin === "works" || origin === "records") {
      navigate(-1);
    } else if (delivery) {
      navigate("/classwork/" + encodeURIComponent(delivery) + "/course?" + new URLSearchParams({task:delivery}), {replace:true});
    } else navigate("/works", {replace:true});
  }

  function openVersion(id: string) {
    if (!entry || id === submissionId) return;
    // Only the student's own task history spans deliveries. Teachers and the
    // single-delivery fallback use the list returned with this receipt.
    const selected = versions?.find(item => item.id === id);
    if (!selected && !entry.versions.some(item => item.id === id)) return;
    const work = selected?.workflows?.[0];
    const path = teacher
      ? teacherSubmissionUrl(id, undefined, context)
      : work
        ? submittedWorkUrl(work.workflowId, id, work.runId)
        : receiptUrl(selected?.delivery ?? entry.submission.delivery_id, id);
    navigate(path, {replace:true, state:location.state});
  }

  const withdrawal=!teacher && entry && !entry.historyOnly && practiceLifecycle().canWithdraw(entry.submission) ?
    <div><button type="button" disabled={busy} onClick={()=>confirm(true)}>撤回提交</button>
    {confirming && <WithdrawalDialog title={entry.task.title} revision={entry.revision}
      createdAt={entry.submission.created_at} busy={busy} onCancel={()=>confirm(false)} onConfirm={async()=>{
      if(busy)return;
      confirm(false);
      setBusy(true);
      setProblem("");
      try { await withdrawReceipt(entry.submission); }
      catch(e){setProblem(e instanceof Error?e.message:"撤回失败，请刷新核对。");}
      finally {setBusy(false);}
    }}/>}
    {problem&&<p role="alert">{problem}</p>}</div>:null;
  const submittedRuns = entry?.submission.runs;
  const requestedRun = query.get("run");
  const run = submittedRun(submittedRuns,requestedRun);
  if (audit || (entry && requestedRun!==null && !run))
    return <main className="cw-page"><button onClick={back}>{backLabel}</button>
      {audit ? <p>提交于 {new Date(audit.createdAt).toLocaleString()} · 已于 {new Date(audit.withdrawnAt).toLocaleString()} 撤回</p>
        : <p role="alert">所选运行不存在或无权查看。</p>}</main>;
  const artifact=entry?.submission.artifact;
  if (entry?.submission.response && (!expectedDelivery || entry.submission.delivery_id === expectedDelivery)) {
    const {task,submission,student,revision} = entry;
    return <main className="cw-page"><article className="cw-answer">
      <button onClick={back}>{backLabel}</button>
      {(versions ?? entry.versions).length > 1 &&
        <SubmissionVersionSelect entry={entry} taskVersions={versions} onVersion={openVersion}/>}
      <p>{student} · 题面 v{revision} · {new Date(submission.created_at).toLocaleString()}</p>
      <h1>{task.title}</h1>{entry.historyOnly ? <p>课程访问权限已到期，仅显示个人提交和评价。</p> : <TaskBrief task={task}/>}
      <h2>提交内容 · {submission.withdrawn_at ? "已撤回" : statusText(submission.status)}</h2>
      {withdrawal}
      <SubmittedInputs entry={entry}/>
      <p className="cw-answer-text">{entry.submission.response.text}</p>
      {teacher && !submission.withdrawn_at
        ? <SubmissionGrade key={owner+submissionId} entry={entry} actor={owner} onSaved={setGraded}/>
        : submission.feedback && <p>教师评语 · {submission.feedback}</p>}
    </article></main>;
  }
  if (!entry || (!run && !artifact) || (expectedDelivery && entry.submission.delivery_id !== expectedDelivery)) {
    const error = result.error ?? (entry ? "此提交不属于当前任务或缺少作品快照。" : "");
    return <main className="wf-v2-loading"><section className="wf-loading-error">
      <p role={error ? "alert" : "status"}>{error || "正在读取提交…"}</p>
      {error && <button onClick={back}>{backLabel}</button>}
    </section></main>;
  }

  const linkContext = new URLSearchParams(context);
  if (teacher) linkContext.set("review", "1");
  function target(workflowId:string, receiptId:string, runId?:string) {
    return submittedWorkUrl(workflowId, receiptId, runId, linkContext);
  }
  const workflowId = artifact?.workflowId ?? run!.document.definition.workflowId;
  const canonical = target(workflowId, submissionId, run?.runId);
  // Old bookmarks, alternate cases, and prior attempts may point to a different
  // work identity. The authorized receipt supplies the definitive work and run IDs.
  if (location.pathname + location.search !== canonical) return <Navigate replace to={canonical} state={location.state}/>;

  // Only the explicit canvas action opts out of opening submission details.
  return <SubmittedWorkflow showResult={location.state?.showResult !== false} key={submissionId} entry={entry} run={run} backLabel={backLabel} onBack={back}
    withdrawal={withdrawal} taskVersions={versions}
    onRun={id => {
      const selected = entry.submission.runs.find(item => item.runId === id);
      if (selected) navigate(target(selected.document.definition.workflowId, submissionId, id), {replace:true, state:location.state});
    }}
    onVersion={openVersion}
    grade={teacher ? <SubmissionGrade key={owner+submissionId} entry={entry} actor={owner} onSaved={setGraded}/> : undefined}/>;
}
