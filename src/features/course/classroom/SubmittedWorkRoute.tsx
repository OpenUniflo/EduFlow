import { ArrowLeft } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import {PracticeConfirmDialog} from "../practice/PracticeConfirmDialog";
import { LinkedWorkDetails } from "../practice/LinkedWorkDetails";
import {SelectedResults} from "../practice/SelectedResults";
import {matchesOrigin,practiceOrigin} from "@/shared/learning/courseLocations";
import {practiceLifecycle,submittedRun} from "@/shared/learning/practiceLifecycle";
import {withdrawReceipt} from "./practiceCommands";
import {practiceWithdrawConfirmation} from "../practice/practiceModel";
import { useContext, useState, useRef, useLayoutEffect } from "react";
import { RoundContext } from "./TaskRound";
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { TaskBrief } from "./PublishPanel";
import { statusText, useClassData } from "./client";
import { SubmissionVersionSelect } from "./SubmissionVersionSelect";
import { receiptUrl, teacherSubmissionUrl, receiptTaskKey, submittedWorkUrl, type ClassReceiptSummary } from "./receiptLinks";
import { SubmittedInputs, SubmittedWorkflow, type ClassReview, type ClassSubmission } from "./SubmittedWorkflow";
import { SubmissionGrade } from "./SubmissionGrade";
import { ClassReadState } from "./ClassReadState";
import { reviewStatusLabel } from "../review/reviewQueue";
import { ReviewFeedback, ReviewState } from "../review/ReviewControls";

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
  const [busy,setBusy]=useState(false);
  const [problem,setProblem]=useState("");
  const [confirming,confirm]=useState(false);
  const [saved,setSaved]=useState<{previous:ClassSubmission;next:ClassSubmission}>();
  const notice=useRef<HTMLParagraphElement>(null);
  const result = useClassData<ClassReview>(teacher ? "submission" : "own-submission", {id: submissionId,...(!teacher && expectedDelivery?{delivery:expectedDelivery}:{})}, 0, true, owner, teacher);
  // Only the acknowledgement of this exact authorized receipt may bridge
  // its own refresh. A permission recheck or different selection starts blank.
  const snapshot=result.data && saved?.previous===result.data ? saved.next :
    result.checking && teacher ? undefined : result.data;
  const audit=snapshot && "audit" in snapshot ? snapshot.audit : undefined;
  const entry = snapshot && !("audit" in snapshot) ? snapshot : undefined;
  const acknowledged=saved && entry && saved.next.submission.id===entry.submission.id &&
    entry.submission.status===saved.next.submission.status;
  useLayoutEffect(()=>{
    if(acknowledged){
      notice.current?.focus({preventScroll:true});
      notice.current?.scrollIntoView?.({block:"nearest"});
    }
  },[acknowledged]);
  const receipts = useClassData<{receipts: ClassReceiptSummary[]}>("my-receipts", {}, 0, !teacher && !!entry, owner).data?.receipts;
  const current = receipts?.find(item => item.id === submissionId);
  const versions = current && receipts?.filter(item => receiptTaskKey(item) === receiptTaskKey(current));

  const context = teacher ? new URLSearchParams(query) : new URLSearchParams();
  for (const key of ["run", "submission", "review"]) context.delete(key);
  const fromCompare = teacher && context.has("left") && context.has("right");
  const origin = location.state?.receiptOrigin;
  const fromPoint=!teacher && expectedDelivery && query.get("receiptId")===submissionId &&
    query.get("task")===expectedDelivery && query.has("station");
  const backLabel = fromPoint?"返回学习点":teacher ? (fromCompare ? "返回对比" : "返回班级提交") : origin === "works" ? "返回作品" : origin === "records" || entry?.historyOnly ? "返回记录" : "返回任务";
  const delivery = expectedDelivery ?? entry?.submission.delivery_id;
  const round = useContext(RoundContext);
  function back(event?: React.MouseEvent) {
    if (round?.acceptBack && !round.acceptBack(event)) return;
    if(fromPoint){
      const next=new URLSearchParams(query);
      for(const key of ["task","receipt","run"])next.delete(key);
      navigate({pathname:location.pathname,search:next.toString()},{replace:true,state:location.state});
    }else if (entry?.historyOnly) {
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
    const place=fromPoint?practiceOrigin(query):undefined;
    // Within a delivery its authorized position cannot change. A different
    // round must prove the same point and lesson in the same edition.
    if (place && fromPoint && ((!selected || selected.delivery===expectedDelivery) ||
      (selected.revision===current?.revision && selected.positions?.filter(p=>matchesOrigin(p,place)).length===1))) {
      const target=selected?.delivery??entry.submission.delivery_id;
      const next=new URLSearchParams(query);
      next.set("task",target);
      next.set("receiptId",id);
      next.set("receipt",id);
      next.delete("run");
      navigate({pathname:"/classwork/"+encodeURIComponent(target)+"/course",search:next.toString()},{replace:true,state:location.state});
      return;
    }
    const work = selected?.workflows?.[0];
    const path = teacher
      ? teacherSubmissionUrl(id, undefined, context)
      : work
        ? submittedWorkUrl(work.workflowId, id, work.runId)
        : receiptUrl(selected?.delivery ?? entry.submission.delivery_id, id);
    navigate(path, {replace:true, state:location.state});
  }

  const grade=teacher && entry && !entry.submission.withdrawn_at ? <>
    {acknowledged && <p ref={notice} tabIndex={-1} role="status" className="cw-grade-saved">
      批阅已保存
      <button type="button" onClick={back}>{backLabel}</button>
    </p>}
    <SubmissionGrade embedded={!!(entry.submission.response || entry.submission.selectedResults)}
      key={owner+submissionId} actor={owner} entry={entry} onSaved={next=>{
        setSaved({previous:entry,next:{...next,readOnly:true}});
      }}/>
  </> : undefined;
  const withdrawal=!teacher && entry && !entry.historyOnly && practiceLifecycle().canWithdraw(entry.submission) ?
    <div><button type="button" disabled={busy} onClick={()=>{setProblem("");confirm(true);}}>撤回提交</button>
      {confirming && <PracticeConfirmDialog native {...practiceWithdrawConfirmation()}
        cancelLabel="保留提交" confirmLabel="确认撤回" busy={busy}
        onCancel={()=>confirm(false)} onConfirm={async()=>{
          if(busy)return;
          setBusy(true);
          setProblem("");
          try { await withdrawReceipt(entry.submission); confirm(false); }
          catch(e){setProblem(e instanceof Error?e.message:"撤回失败，请刷新核对。");}
          finally {setBusy(false);}
        }}>
        <p>{entry.task.title} · 题面 v{entry.revision} · {new Date(entry.submission.created_at).toLocaleString()}</p>
        {problem && <p role="alert">{problem}</p>}
      </PracticeConfirmDialog>}
    </div>:null;
  const submittedRuns = entry?.submission.runs;
  const requestedRun = query.getAll("run").length>1?"":query.get("run");
  const run = submittedRun(submittedRuns,requestedRun);
  if (audit || (entry && requestedRun!==null && !run))
    return <main className="cw-page"><Button icon={<ArrowLeft size={16} />} onClick={back}>{backLabel}</Button>
      {audit ? <p>提交于 {new Date(audit.createdAt).toLocaleString()} · 已于 {new Date(audit.withdrawnAt).toLocaleString()} 撤回</p>
        : <p role="alert">所选运行不存在或无权查看。</p>}</main>;
  const artifact=entry?.submission.artifact;
  if ((entry?.submission.response || entry?.submission.selectedResults) && (!expectedDelivery || entry.submission.delivery_id === expectedDelivery)) {
    const {task,submission,student,revision} = entry;
    return <main className="cw-page"><article className="cw-answer cw-work-receipt">
      <Button icon={<ArrowLeft size={16} />} onClick={back}>{backLabel}</Button>
      {(versions ?? entry.versions).length > 1 &&
        <SubmissionVersionSelect teacher={teacher} entry={entry} taskVersions={versions} onVersion={openVersion}/>}
      <p>{student} · 题面 v{revision} · {new Date(submission.created_at).toLocaleString()}</p>
      <h1>{task.title}</h1>
      {entry.historyOnly ? <p>课程访问权限已到期，仅显示个人提交和评价。</p> :
        <details className="cw-brief"><summary>查看任务要求</summary><TaskBrief task={task} sources={entry.outputSources}/></details>}
      {teacher && !acknowledged && <ReviewState review={entry.review}/>}
      <h2>提交内容 · {submission.withdrawn_at ? "已撤回" : teacher ? reviewStatusLabel(submission.status,entry.review,statusText(submission.status)) : statusText(submission.status)}</h2>
      {withdrawal}
      <SubmittedInputs entry={entry}/>
      {submission.selectedResults?<SelectedResults task={task} receipt={submission.selectedResults}/>:<><p className="cw-answer-text">{submission.response?.text}</p><LinkedWorkDetails work={submission.response?.linkedWork}/></>}
      {!teacher && <ReviewFeedback feedback={{criterionReview:submission.criterionReview}}/>}
      {grade ?? (submission.feedback && <p>教师评语 · {submission.feedback}</p>)}
    </article></main>;
  }
  if (!entry || (!run && !artifact) || (expectedDelivery && entry.submission.delivery_id !== expectedDelivery)) {
    const error = result.error ?? (entry ? "此提交不属于当前任务或缺少作品快照。" : "");
    return <ClassReadState title={teacher?"批阅详情":"提交回执"} loading="正在读取提交…" error={error}
      backLabel={backLabel} onBack={back} onRetry={result.reload}/>;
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
  // A scoped receipt stays on its course route, including on reload. The
  // course rechecks that placement and this component rechecks the receipt.
  if (!fromPoint && location.pathname + location.search !== canonical)
    return <Navigate replace to={canonical} state={location.state}/>;

  // Only the explicit canvas action opts out of opening submission details.
  return <SubmittedWorkflow showResult={location.state?.showResult !== false} key={submissionId} entry={entry} run={run} backLabel={backLabel} onBack={back}
    withdrawal={withdrawal} taskVersions={versions}
    onRun={id => {
      const selected = entry.submission.runs.find(item => item.runId === id);
      if (!selected) return;
      const next=new URLSearchParams(query);
      next.set("run",id);
      navigate(fromPoint ? {search:next.toString()} : target(selected.document.definition.workflowId, submissionId, id),
        {replace:true,state:location.state});
    }}
    onVersion={openVersion}
    grade={grade}/>;
}
