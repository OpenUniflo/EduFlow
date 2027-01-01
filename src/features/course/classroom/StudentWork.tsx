import { ClassReadState } from "./ClassReadState";
import {submissionRun} from "../learningPoints/runBinding";
import {practiceWithdrawConfirmation} from "../practice/practiceModel";
import {PracticeBlock} from "../practice/PracticeGapLinks";
import {deliveryActions,withdrawDelivery,startDelivery,submitDelivery} from "./practiceCommands";
import type { WorkflowLaunchContext } from "@/shared/learning/workflowLaunch";
import { practiceLabel } from "./labels";
import {submissionSummary} from "../practice/resultPresentation";
import {inspectWork,openOutputWorkflow,verifyWorkChoice} from "./taskReview";
import {PracticeConfirmDialog,PracticeDialog,usePracticeConfirmation,useSubmitConfirmation} from "../practice/PracticeConfirmDialog";
import {workflowCopyId} from "../learningPoints/outputSnapshot";
import {usePracticeInputs,type CaseLaunch} from "./usePracticeInputs";
import {PracticeOutputs, SelectedInputs} from "./PracticeOutputs";
import { verifyPreview, WorkPreview } from "./WorkPreview";
import type {WorkArtifact} from "./workArtifact";
import { practiceHeading, PracticeLocation, RoundContext, TaskRound, TaskAccessCheck } from "./TaskRound";
import {WorkflowDialog} from "@/features/workflow/editor/v2/WorkflowDialog";
import {uploadKeys} from "@/features/workflow/domain/v2/files";
import { AnswerTask } from "./AnswerTask";
import {ResultTask} from "./ResultTask";
import {useCaseFiles,checkCase} from "./CaseFiles";
import { WorkflowWorkspace } from "@/features/workflow/editor/v2/WorkflowWorkspace";
import {AssessedTask} from "./AssessedTask";
import { receiptUrl, submittedWorkUrl } from "./receiptLinks";
import { useContext, useEffect, useRef, useState } from "react";
import { useClassData, statusText } from "./client";
import {
  sameInput,
  type PracticeDelivery,
  type PracticeRun,
  type PracticeSubmission,
} from "./model";
import { TaskScreen, CaseProgress } from "./TaskScreen";
import { WorkflowV2Route } from "@/features/workflow/pages/WorkflowV2Entry";
import { browserWorkflow } from "@/shared/browser/release";
import { cloudWorkflowDisabledMessage } from "@/features/workflow/repository/v2/WorkflowApiV2";
import { workflowApiV2 } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import { BrowserWorkflowApi } from "@/features/workflow/browser/BrowserWorkflowApi";
import type { WorkflowSummaryV2 } from "@/features/workflow/domain/v2/types";
import { updateAccountData } from "@/shared/browser/accountStore";
import { SubmittedWorkRoute } from "./SubmittedWorkRoute";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FrozenRunViewer, ResourceUsage } from "./FrozenRunViewer";
import {
  practiceDraftCategory,

  readOrMigratePracticeDraft,
  readPracticeDraft,
  removePracticeRun,
  resumeWorkflowId,
  switchPracticeWorkflow,
  type StoredPracticeDraft,
} from "./studentWorkDraft";
import { loadStudentWorkSummary, studentWorkMeta } from "./studentWorks";
import { WorkChoices } from "../practice/WorkChoices";
import "./classroom.css";
type Selection = {workflowId:string;run?:CaseLaunch};
export function StudentTask({ owner, deliveryId, close }: { owner: string; deliveryId: string; close(): void }) {
  const [refresh, reload] = useState(0);
  const summary = useContext(RoundContext)?.items.find(item=>item.id===deliveryId);
  const result = useClassData<PracticeDelivery>(
    "delivery",
    { id: deliveryId },
    refresh, true, owner,
  );
  if (!result.data) {
    const denied=result.status===403 || result.status===404;
    const error=denied ? "当前无法访问这项任务，请返回课程核对发放范围。" :
      result.status===409 ? "任务版本已变化，请重新核对。" : result.error;
    return <ClassReadState title={!error && summary ? practiceHeading(summary):undefined}
      loading="正在读取任务…" error={error}
      backLabel="返回课程" onBack={close} retryLabel="重新核对任务" onRetry={result.reload}>
      {error && !denied && result.status!==409 && <p>若刚刚提交，请先核对结果，避免重复提交。任务仍可作答时，会恢复本标签页中已保存的草稿。</p>}
    </ClassReadState>;
  }
  return <TaskAccessCheck checking={result.checking}>
      <DeliveryTask key={JSON.stringify([owner,deliveryId,result.data.releaseId,!!result.data.blocked])}
        owner={owner} deliveryId={deliveryId} close={close} delivery={result.data} recheck={result.reload} refresh={()=>reload(n=>n+1)}/>
  </TaskAccessCheck>;
}
function DeliveryTask({owner,deliveryId,close,delivery,refresh,recheck}:{
  owner:string;deliveryId:string;close():void;delivery:PracticeDelivery;refresh():void;recheck():void;
}) {
  const [params]=useSearchParams();
  const receipt = params.get("receipt");
  if (receipt !== null) return receipt
    ? <SubmittedWorkRoute key={owner+receipt} owner={owner} submissionId={receipt} expectedDelivery={deliveryId}/>
    : <p role="alert">无法找到指定提交。</p>;
  if (delivery.task.mode === "instruction") {
    return <AnswerTask key={[owner,deliveryId,delivery.releaseId].join(":")} d={delivery} owner={owner} close={close} recheck={recheck}/>;
  }
  if(delivery.latest&&deliveryActions(delivery).viewOnly)
    return <ResultTask key={delivery.latest.id} d={delivery} owner={owner} close={close} refresh={refresh}/>;
  if(delivery.task.guidance??delivery.task.rubric)return <AssessedTask owner={owner} d={delivery} close={close} refresh={refresh}/>
  return (
    <TaskWorkspace
      owner={owner}
      close={close}
      d={delivery}
      refresh={refresh}
    />
  );
}
function submissionStatusText(item: PracticeSubmission) {
  return item.withdrawn_at ? "已撤回" : statusText(item.status, true);
}
function TaskWorkspace({
  owner,
  close,
  d,
  refresh,
}: {
  owner: string;
  close(): void;
  d: PracticeDelivery;
  refresh(): void;
}) {
  const [promptId,ask]=useState("");
  const [artifact,setArtifact]=useState<WorkArtifact>();
  const linked=usePracticeInputs(owner,d);
  const {task,ui:fileInputs,uploading,ready}=useCaseFiles(owner,linked.effective);
  const category = practiceDraftCategory(d.id);
  const [draft, setDraft] = useState<StoredPracticeDraft>(),
    [active, setActive] = useState<Selection>(),
    [inspect, openRun] = useState<PracticeRun>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [workPicker, setWorkPicker] = useState(false),
    workSearch = useState(""),
    [currentWork, setCurrentWork] = useState<WorkflowSummaryV2>(),
    [currentWorkError, setCurrentWorkError] = useState(""),
    [currentWorkRefresh, setCurrentWorkRefresh] = useState(0),
    [withdrawCandidateId, setWithdrawCandidateId] = useState<string>(),
    [withdrawingId, setWithdrawingId] = useState<string>();
  const {confirming,setSubmitTrigger,cancelSubmit}=useSubmitConfirmation();
  const detailTrigger = useRef<HTMLElement | null>(null);
  const detailRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (inspect) detailRef.current?.scrollIntoView({ block: "start" });
  }, [inspect]);
  const navigate = useNavigate();
  useEffect(() => {
    let live = true;
    void readOrMigratePracticeDraft(owner, d)
      .then((stored) => {
        if (!live) return;
        const resumed = resumeWorkflowId(d);
        setDraft(
          stored.workflowId || !resumed
            ? stored
            : { ...stored, workflowId: resumed },
        );
      })
      .catch(() => {
        if (live) setError("无法读取本机作业，请允许浏览器使用本机存储。");
      });
    return () => {
      live = false;
    };
  }, [owner, category, d.releaseId]);
  useEffect(() => {
    const workflowId = draft?.workflowId;
    if (!workflowId) {
      setCurrentWork(undefined);
      setCurrentWorkError("");
      return;
    }
    let live = true;
    setCurrentWorkError("");
    setCurrentWork((previous) =>
      previous?.workflowId === workflowId ? previous : undefined,
    );
    void loadStudentWorkSummary(workflowApiV2, workflowId)
      .then((summary) => {
        if (!live) return;
        setCurrentWork((previous) => ({
          ...(previous?.workflowId === workflowId ? previous : {}),
          ...summary,
          sourceName:
            previous?.workflowId === workflowId
              ? previous.sourceName
              : undefined,
        }));
      })
      .catch(() => {
        if (live)
          setCurrentWorkError(
            "已选工作流的名称暂时无法读取，但仍可继续操作。",
          );
      });
    return () => {
      live = false;
    };
  }, [draft?.workflowId, currentWorkRefresh]);
  const runs = draft?.runs ?? [],
    history = d.history ?? [];
  const canSubmit = !uploading && !!draft && linked.actions.canPrepareSubmit;
  const mutable = !deliveryActions(d).viewOnly;
  const [removeId,setRemoveId]=useState<string>();
  const removing=runs.find(run=>run.runId===removeId);
  const withdrawCandidate = history.find(
    (item) => item.id === withdrawCandidateId,
  );
  const withdrawal=withdrawCandidate && practiceWithdrawConfirmation(history.length-history.indexOf(withdrawCandidate));
  const currentRunDefinition = draft?.workflowId
    ? draft.runs.find(
        (run) => run.document.definition.workflowId === draft.workflowId,
      )?.document.definition
    : undefined;
  const currentWorkName = currentWork?.name ?? currentRunDefinition?.name;
  const currentWorkRevision =
    currentWork?.revision ?? currentRunDefinition?.revision;
  async function save(change: (current: StoredPracticeDraft) => StoredPracticeDraft) {
    if (!draft) return;
    const updated = await updateAccountData<StoredPracticeDraft>(
      owner,
      category,
      (current) => {
        const base = readPracticeDraft(current, d.releaseId) ?? draft;
        return change(base);
      },
    );
    setDraft(updated);
  }
  /** Resolve the selected work once; the task never quietly forks a new copy. */
  async function ensureWorkflowId() {
    if (!draft) throw new Error("任务草稿仍在读取，请稍后重试。");
    if (draft.workflowId) return draft.workflowId;
    const resumed = resumeWorkflowId(d);
    if (resumed) {
      await save((current) => ({ ...current, workflowId: resumed }));
      return resumed;
    }
    let workflowId: string;
    if (task.starter && workflowApiV2 instanceof BrowserWorkflowApi) {
      const opened = await workflowApiV2.openClassStarter(
        d.id,
        task.starter.root,
        task.starter.children,
      );
      workflowId = opened.workflowId;
    } else {
      const created = await workflowApiV2.useTemplate(task.workflowTemplateId, {
        fresh: true,
        creationId: d.id,
        name: task.title,
      });
      workflowId = created.workflowId;
    }
    await save((current) => ({ ...current, workflowId }));
    return workflowId;
  }
  async function editWorkflow() {
    if (!draft || busy || !linked.actions.canStart) return;
    setBusy(true);
    setError("");
    try {
      await startDelivery(d);
      setActive({ workflowId: await ensureWorkflowId() });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function run(caseId: string,confirmed=false) {
    if (!browserWorkflow || !linked.actions.canRun) return;
    if(!confirmed&&uploadKeys(d.task.cases.find(c=>c.id===caseId)?.input).length){ask(caseId);return}
    if(uploading)return;
    const selected=task.cases.find(c=>c.id===caseId);
    if(!selected)return;
    try{checkCase(selected.input)}catch(e){setError((e as Error).message);return}
    if (!draft || busy) return;
    setBusy(true);
    setError("");
    try {
      const workflowId=await ensureWorkflowId();
      const run=await linked.prepareRun(workflowId,[selected]);
      await startDelivery(d);
      setActive({workflowId,run});
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const {ask:askSwitch,dialog}=usePracticeConfirmation();
  function confirmSwitch(workflowId:string) {
    const count=runs.filter(run=>run.document.definition.workflowId!==workflowId).length;
    return !count || askSwitch("本机草稿将移除 "+count+" 次练习记录。已提交的作品和已保存的成果会保留。");
  }
  function switchWork(current:StoredPracticeDraft,workflowId:string) {
    if(current.runs.some(row=>row.document.definition.workflowId!==workflowId && !runs.some(r=>r.runId===row.runId)))
      throw Error("本机练习记录已变化，请重新打开任务核对。");
    return switchPracticeWorkflow(current,workflowId);
  }
  async function pickWorkflow(item: WorkflowSummaryV2) {
    if (!draft || busy || !await confirmSwitch(item.workflowId)) return;
    setBusy(true);
    setError("");
    try {
      const document=await workflowApiV2.get(item.workflowId);
      verifyWorkChoice(task,document,item.workflowId,item.revision);
      await save(current=>switchWork(current,item.workflowId));
      setCurrentWork(item);
      setCurrentWorkError("");
      setCurrentWorkRefresh((value) => value + 1);
      setWorkPicker(false);
      setActive(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const sample=active?.run?.cases[0];
  const launch: WorkflowLaunchContext = active?.run ? {...active.run.context,caseId:sample?.id} : {
    courseId: task.courseId,
    assignmentId: task.id,
    workflowTemplateId: task.workflowTemplateId,
    deliveryId: d.id,
    releaseId: d.releaseId,
  };
  async function choose(id: string) {
    if (!active?.run || !sample) return;
    try {
      if (!(workflowApiV2 instanceof BrowserWorkflowApi))
        throw new Error("请在浏览器执行版完成本次实践任务。");
      const record = await workflowApiV2.classRun(id, sample.id, launch);
      await linked.verifyRun(active.run);
      if (!sameInput(sample.input, record.input))
        throw new Error("这次运行使用了其他输入，请运行当前指定案例后再选择。");
      if (runs.length >= 12 && !runs.some((r) => r.runId === id))
        throw new Error("本机最多保留 12 次练习，请先移除一次。");
      await save((current) => {
        const workflowId =
          current.workflowId ?? record.document.definition.workflowId;
        if (record.document.definition.workflowId !== workflowId)
          throw new Error("这次运行来自另一个工作流，请从当前作品重新运行。");
        return {
          ...current,
          workflowId,
          runs: [...current.runs.filter((r) => r.runId !== id), {...record,outputInputs:launch.outputInputs}],
        };
      });
      setActive(undefined);
      openRun(record);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function previewWork(trigger:HTMLButtonElement) {
    if (!canSubmit || busy) return;
    setBusy(true);
    setError("");
    try {
      const id=await ensureWorkflowId();
      await linked.submission.verify(id);
      setArtifact(undefined);
      setSubmitTrigger(trigger);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (!canSubmit || busy || !artifact || artifact.workflowId!==draft?.workflowId) return;
    setBusy(true);
    setError("");
    try {
      const {inputs}=linked.submission;
      await verifyPreview(task,artifact,{owner,runs,inputs,deliveryId:d.id,releaseId:d.releaseId});
      await submitDelivery(owner,d,artifact,inputs,task.submissionMode==="definition"?undefined:await submissionRun(runs,artifact,inputs));
      setSubmitTrigger(null);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function withdraw(submissionId: string) {    if (withdrawingId) return;
    setWithdrawingId(submissionId);
    setError("");
    try {
      await withdrawDelivery(d,submissionId);
      setWithdrawCandidateId(undefined);
      openRun(undefined);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWithdrawingId(undefined);
    }
  }
  function leaveWorkflow() {
    setActive(undefined);
    setCurrentWorkRefresh((value) => value + 1);
  }
  if(active?.run && !linked.matches(active.run))return <main className="cw-page">
    <p role="alert">任务或引用版本已失效，请重新选择。</p>
    <button onClick={leaveWorkflow}>返回任务</button>
  </main>;
  if (active)
    return (
      <div className="cw-run-workspace">
        <WorkflowWorkspace.Provider value={{
          back: `返回${practiceLabel}`,
          caseName: sample?.name,
          badge: sample && <span className="wf-context-caption" title={task.title}>{task.title} · {sample.name} · 第 {d.roundNumber??1} 轮 · 题面 v{d.revision}</span>
        }}>
        <WorkflowV2Route
          ownerId={owner}
          workflowId={active.workflowId}
          navigation={null}
          onBack={leaveWorkflow}
          onOpen={(workflowId) => setActive(workflowId===active.workflowId?active:{workflowId})}
          launchContext={{ ...launch, workflowInput: sample?.input }}
          verifyInputs={active.run ? () => linked.verifyRun(active.run!,"launch") : undefined}
          assignmentResources={sample ? (id) => (
            <LiveUsage runId={id} caseId={sample.id} launch={launch} />
          ) : undefined}
          assignmentRunLabel={sample ? (
            "保存本机练习 · 已保存 " + runs.length + " 次"
          ) : undefined}
          onAssignmentRun={sample ? (id) => void choose(id) : undefined}
        />
        </WorkflowWorkspace.Provider>
        {error && (
          <p className="cw-toast" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  const counts = task.cases.map(c => runs.filter(r => r.caseId === c.id).length);
  const latestHistory = history[0];
  return (
    <main className="cw-page cw-task-page">
      {dialog}
      <TaskScreen sources={d.outputSources} task={task} context={"题面 v" + d.revision}
        tools={<><PracticeLocation delivery={d} close={close}/><TaskRound delivery={d}/></>}
        receipt={history.length > 0 && (
            <>
              {d.latest ? (
                <p>
                  <b>{submissionStatusText(d.latest)}</b> ·{" "}
                  {new Date(d.latest.created_at).toLocaleString()} ·{" "}
                  {d.latest.metrics?.runs == null ? "工作流作品" : d.latest.metrics.runs+" 次运行"}
                </p>
              ) : (
                <p><b>已撤回</b> · 最近一次提交已撤回，可以修改后重新提交。</p>
              )}
              {d.latest?.feedback && <p>教师反馈：{d.latest.feedback}</p>}
              {d.latest && (
                <button
                  onClick={() => {
                    const receipt = d.latest!;
                    const target = receipt.work ? submittedWorkUrl(receipt.work.workflowId, receipt.id, receipt.work.runId)
                      : receiptUrl(d.id, receipt.id);
                    navigate(target, {state:{receiptOrigin:"task", fromReceiptButton:true}});
                  }}
                >
                  {d.latest.work?"查看已交工作流":"查看提交"}
                </button>
              )}
              <h3>提交历史 · {history.length} 次</h3>
              <ul className="cw-list cw-submission-history">
                {history.map((item, index) => (
                  <li key={item.id} className={item.withdrawn_at ? "is-withdrawn" : ""}>
                    <span>
                      <strong>第 {history.length - index} 次 · {submissionStatusText(item)}</strong>
                      <small>{new Date(item.created_at).toLocaleString()} · {item.metrics?.runs == null ? "工作流作品" : item.metrics.runs+" 次运行"}</small>
                    </span>
                    <span className="cw-submission-actions">
                      <button onClick={() => navigate(receiptUrl(d.id, item.id), {state:{receiptOrigin:"task",fromReceiptButton:true}})}>查看</button>
                      {deliveryActions(d).canWithdraw(item) && (
                        <button
                          className="cw-danger"
                          disabled={Boolean(withdrawingId)}
                          onClick={() => setWithdrawCandidateId(item.id)}
                        >
                          撤回
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        work={mutable && (
            <>
              <PracticeOutputs owner={owner} d={d} runs={runs} workflowId={draft?.workflowId} linked={linked} onSelect={async(input,item,body)=>{
                if(body.type==="workflow"){
                  if(!draft || busy) throw Error("请等待任务草稿读取完成。");
                  if(!await confirmSwitch(workflowCopyId(d.id,item.id)))return false as const;
                  const opened=await openOutputWorkflow(d,item.id,body);
                  await inspectWork(task,opened.workflowId);
                  await save(current=>switchWork(current,opened.workflowId));
                }
                linked.select(input,item,body);
              }}/>
              <PracticeBlock delivery={d} back={close}/>
              {promptId&&<WorkflowDialog title="启动输入" className="wf-run-dialog" onClose={()=>{if(!uploading)ask("")}}>
                <div className="wf-schema-form">{fileInputs[task.cases.findIndex(c=>c.id===promptId)]}</div>
                <div className="wf-dialog-actions"><button disabled={uploading} onClick={()=>ask("")}>取消</button>
                <button className="primary" disabled={uploading||!ready(promptId)} onClick={()=>{ask("");void run(promptId,true)}}>运行</button></div>
              </WorkflowDialog>}
              <div className="cw-task-work-actions">
                <button className="cw-primary" disabled={!draft || busy || !linked.actions.canStart} onClick={() => void editWorkflow()}>
                  编辑当前工作流
                </button>
                <button disabled={!draft || busy || !linked.actions.canStart} onClick={() => setWorkPicker(true)}>
                  更换工作流
                </button>
                <small>
                  {draft?.workflowId ? (
                    <>
                      当前工作流：
                      {currentWorkName ??
                        (currentWorkError
                          ? "名称暂时无法读取"
                          : "正在读取…")}
                      {currentWorkName
                        ? ` · v${currentWorkRevision ?? "?"}`
                        : ""}
                      {currentWork?.sourceName
                        ? ` · ${currentWork.sourceName}`
                        : ""}
                      。提交时冻结版本。
                    </>
                  ) : (
                    "默认使用本任务的起步工作流"
                  )}
                </small>
              </div>
              {!browserWorkflow && task.cases.length > 0 && <p role="status">{cloudWorkflowDisabledMessage}</p>}
              <CaseProgress
                task={task}
                counts={counts}
                open={run}
                missingInputs={linked.missing.map(link=>link.input)}
                disabled={!browserWorkflow || !draft || busy || !linked.actions.canStart}
                suppressPrimary
              />
              <h3>
                本机练习记录 · {runs.length} 次
              </h3>
              {runs.map((r, i) => (
                <div className="cw-row" key={r.runId}>
                  <button onClick={e => {detailTrigger.current=e.currentTarget;openRun(r);}}>
                    {task.cases.find((c) => c.id === r.caseId)?.name} · 运行{" "}
                    {i + 1}
                  </button>
                  <button disabled={busy} onClick={()=>setRemoveId(r.runId)}>移除</button>
                </div>
              ))}
            </>
          )}
        footer={<>{error && <p role="alert">{error}</p>}{mutable ?
          <div className="cw-submit-foot"><strong>{d.blocked ?? (latestHistory?.withdrawn_at ? "已撤回，可重新提交作品" : submissionSummary(task))}</strong>
          <button className="cw-primary" disabled={!canSubmit||busy} onClick={event=>void previewWork(event.currentTarget)}>{history.length?"重新提交":"提交作业"}</button></div> :
          <div className="cw-submit-foot"><strong>已提交作品</strong></div>}</>}
      />
      {removing && mutable && <PracticeConfirmDialog native title="移除练习记录"
        kicker={task.title+" · "+(task.cases.find(c=>c.id===removing.caseId)?.name??"运行")+" · 第 "+(runs.indexOf(removing)+1)+" 次"}
        description="移除后无法再从本机查看这次运行。已提交的作品和已保存的成果不受影响。"
        confirmLabel="确认移除" cancelLabel="取消" busy={busy}
        onCancel={()=>setRemoveId(undefined)} onConfirm={()=>{
          setRemoveId(undefined);
          void save(current=>removePracticeRun(current,removing.runId))
            .then(()=>{if(inspect?.runId===removing.runId)openRun(undefined);})
            .catch(e=>setError(e.message));
        }}>
        <p>{removing.document.definition.name} v{removing.document.definition.revision}</p>
      </PracticeConfirmDialog>}
      {inspect && mutable && (
        <article ref={detailRef} className="cw-card">
          <header>
            <h2>运行详情</h2>
            <button
              onClick={() => {
                openRun(undefined);
                detailTrigger.current?.focus();
              }}
            >
              关闭详情
            </button>
          </header>
          <FrozenRunViewer run={inspect} context={task.title+" · "+(task.cases.find(c=>c.id===inspect.caseId)?.name??"选中的运行")} />
        </article>
      )}
      {confirming && <PracticeConfirmDialog native title="确认提交作业"
        kicker={d.className+" · 题面 v"+d.revision+" · 第 "+(history.length+1)+" 次提交"}
        description={"以下内容将提交给教师批阅。"+submissionSummary(task)}
        cancelLabel="返回检查" confirmLabel="确认提交" busy={busy} confirmDisabled={!canSubmit || !artifact}
        onCancel={cancelSubmit} onConfirm={()=>void submit()}>
        <SelectedInputs task={task} sources={d.outputSources} selected={linked.submission.selected} definitionOnly={task.submissionMode==="definition" || task.submissionMode==="results" || task.submissionMode==="proofs"}/>
        {draft?.workflowId&&<WorkPreview id={draft.workflowId} task={task} selection={{owner,runs,inputs:linked.submission.inputs,deliveryId:d.id,releaseId:d.releaseId}} onReady={setArtifact}/>}
        {error && <p role="alert">{error}</p>}
      </PracticeConfirmDialog>}
      {workPicker && (
        <PracticeDialog label="更换工作流" close={()=>{if(!busy)setWorkPicker(false);}} className="cw-dialog cw-work-picker">
          <header>
            <h2>更换工作流</h2>
            <button disabled={busy} onClick={() => setWorkPicker(false)}>关闭</button>
          </header>
          <p>只显示你自己的工作流。更换后会移除其他作品的练习记录，案例输入规则不变。{submissionSummary(task)}</p>
          <WorkChoices api={workflowApiV2} source="portfolio" search={workSearch}
            empty={<p>还没有可用作品。可以先编辑当前工作流或新建一个作品。</p>}>
            {items => (
              <ul className="cw-list cw-work-list">
                {items.map((item) => {
                  const current = item.workflowId === draft?.workflowId;
                  return (
                    <li key={item.workflowId} className={current ? "is-current" : undefined}>
                      <span>
                        <strong>{item.name}</strong>
                        <small>{current ? "当前 · " : ""}{studentWorkMeta(item)}</small>
                      </span>
                      <button
                        disabled={busy || current}
                        aria-current={current || undefined}
                        onClick={() => void pickWorkflow(item)}
                      >
                        {current ? "当前" : "选择"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </WorkChoices>
          {error && <p role="alert">{error}</p>}
        </PracticeDialog>
      )}
      {withdrawCandidate && withdrawal && <PracticeConfirmDialog native {...withdrawal}
        cancelLabel="保留提交" confirmLabel="确认撤回" busy={!!withdrawingId}
        onCancel={()=>setWithdrawCandidateId(undefined)} onConfirm={()=>void withdraw(withdrawCandidate.id)}>
        {error && <p role="alert">{error}</p>}
      </PracticeConfirmDialog>}
    </main>
  );
}

function LiveUsage({
  runId,
  caseId,
  launch,
}: {
  runId: string;
  caseId: string;
  launch: WorkflowLaunchContext;
}) {
  const [record, setRecord] = useState<PracticeRun>();
  useEffect(() => {
    let active = true;
    if (workflowApiV2 instanceof BrowserWorkflowApi)
      void workflowApiV2
        .classRun(runId, caseId, launch)
        .then((r) => {
          if (active) setRecord(r);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [runId, caseId, launch]);
  return record ? <ResourceUsage run={record} /> : null;
}
