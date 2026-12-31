import {submissionRun} from "../learningPoints/runBinding";
import {practiceWithdrawConfirmation} from "../practice/practiceModel";
import {deliveryActions,withdrawDelivery,startDelivery,submitDelivery} from "./practiceCommands";
import { classroomSubmissionLabel, practiceLabel } from "./labels";
import {usePracticeInputs,type CaseLaunch} from "./usePracticeInputs";
import {PracticeOutputs, SelectedInputs} from "./PracticeOutputs";
import {resumeWorkflowId} from "./studentWorkDraft";
import { verifyPreview, WorkPreview } from "./WorkPreview";
import type {WorkArtifact} from "./workArtifact";
import { WorkflowTransfer } from "@/features/workflow/editor/v2/WorkflowTransfer";
import { type WorkflowPackage, packageNeeds } from "@/features/workflow/domain/v2/workflowPackage";
import { TaskRound } from "./TaskRound";
import { WorkflowDialog } from "@/features/workflow/editor/v2/WorkflowDialog";
import {uploadKeys} from "@/features/workflow/domain/v2/files";
import {useCaseFiles,checkCase} from "./CaseFiles";
import { CaseRunButton, WorkflowWorkspace } from "@/features/workflow/editor/v2/WorkflowWorkspace";
import { latestCaseAttempts } from "./practicePresentation";
import { useEffect, useState, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { History, ArrowLeft, Play, Send, X } from "lucide-react";
import { WorkflowV2Route } from "@/features/workflow/pages/WorkflowV2Entry";
import { browserWorkflow } from "@/shared/browser/release";
import { cloudWorkflowDisabledMessage } from "@/features/workflow/repository/v2/WorkflowApiV2";
import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import { receiptUrl } from "./receiptLinks";
import {PracticeBlock} from "../practice/PracticeGapLinks";
import {PracticeConfirmDialog} from "../practice/PracticeConfirmDialog";
import { studentWorkMeta } from "./studentWorks";
import { WorkChoices } from "../practice/WorkChoices";
import { Modal } from "./RatingStudio";
import { TaskLink, linkWork } from "./TaskLink";
import {RunSummary} from "./FrozenRunViewer";
import {AssessedBody} from "./AssessedBody";
import {
  browserApi,
  category,
  digest,
  upgradePractice,
  inspectWork, openOutputWorkflow,
  type Attempt,
  type Progress,
} from "./taskReview";
import { statusText } from "./client";
import { sameInput, type PracticeDelivery, type PracticeCase } from "./model";

export function AssessedTask({
  owner,
  d,
  close,
  refresh,
}: {
  owner: string;
  d: PracticeDelivery;
  close(): void;
  refresh(): void;
}) {
  const [artifact,setArtifact]=useState<WorkArtifact>();
  const linked=usePracticeInputs(owner,d);
  const canRun = browserWorkflow && linked.actions.canRun;
  const {task,ui:fileInputs,uploading,ready}=useCaseFiles(owner,linked.effective),
    r = (task.guidance??task.rubric)!,
    key = category(d);
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const [progress, store] = useState<Progress>();
  const [setup,configure]=useState<WorkflowPackage>();
  const [work, setWork] = useState<Awaited<ReturnType<typeof inspectWork>>>();
  const [filePrompt,promptFiles]=useState<string[]>();
  const [selection, choose] = useState(task.cases[0]?.id??"");
  const [launch,enqueue]=useState<CaseLaunch>();
  const queue=launch?.cases??[];
  const [request, signal] = useState<string>();
  const [error, fail] = useState("");
  const [loading, lock] = useState("");
  const [workApi, pick] = useState<ReturnType<typeof browserApi>>();
  const stopAfterCase = useRef(false);
  const [detail, report] = useState<string>();
  const [history, inspect] = useState(false);
  const [confirm, confirming] = useState<string>();
  const [focus, locate] = useState<string>();
  const [dirty, mark] = useState(false);
  const [size, batch] = useState(0);
  const active = useRef(false);
  const call = useRef(false);
  const canvas = params.get("canvas") === "1" && linked.actions.canStart;
  const pending = loading !== "" || queue.length > 0;
  const blocked = uploading||pending || !progress || !!d.blocked;
  const historyRows = progress?.history ?? [];
  const recent = latestCaseAttempts(historyRows, task.cases, d.releaseId, work).filter(row=>sameInput(row.input,task.cases.find(c=>c.id===row.caseId)?.input));
  const current = recent.find((a) => a.caseId === selection);
  const sample = queue[0] ?? task.cases.find((c) => c.id === selection);
  const selected = historyRows.find((a) => a.runId === detail);
  const wid = work?.definition.workflowId;
  const ctx = launch?.context ?? {
    outputInputs: linked.inputs,
    deliveryId: d.id,
    releaseId: d.releaseId,
    courseId: task.courseId,
    assignmentId: task.id,
    workflowTemplateId: task.workflowTemplateId,
  };
  function page(visible: boolean) {
    const next = new URLSearchParams(params);
    if (visible) next.set("canvas", "1");
    else next.delete("canvas");
    setParams(next, { replace: true });
  }
  async function save(change: (p: Progress) => Progress) {
    const next = await updateAccountData<Progress>(owner, key, (x) => change(x ?? { history: [] }));
    store(next);
    return next;
  }
  useEffect(() => {
    let alive = true;
    void (async () => {
      let data = await readAccountData<Progress>(owner, key);
      if(data && ("auto" in data || "consent" in data || data.history.some(h=>h.selfReview))){
        data=await updateAccountData<Progress>(owner,key,p=>upgradePractice(p??{history:[]}));
      }
      const resumed = resumeWorkflowId(d);
      if (!data && !d.blocked && resumed) {
        await browserApi().get(resumed);
        if (!alive) return;
        await linkWork(owner,d,resumed);
        data = await readAccountData<Progress>(owner,key);
      } else if (!data && !d.blocked && r.source === "preset" && task.starter) {
        const opened = await browserApi().openClassStarter(d.id, task.starter.root, task.starter.children);
        if (!alive) return;
        await linkWork(owner, d, opened.workflowId, true);
        data = await readAccountData<Progress>(owner, key);
      }
      if (!alive) return;
      store(data ?? { history: [] });
      if (data?.workflowId) {
        const loaded = await inspectWork(task, data.workflowId);
        if (alive) {
          setWork(loaded);
          if (canvas && !d.started) await startDelivery(d);
        }
      }
    })().catch((e) => {
      if (alive) {
        fail(e.message);
        store((p) => p ?? { history: [] });
      }
    });
    return () => {
      alive = false;
    };
  }, [key, owner]);
  async function busy(message: string, fn: () => Promise<void>) {
    if (active.current) return;
    active.current = true;
    lock(message);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail((e as Error).message);
      enqueue(undefined);
      signal(undefined);
    } finally {
      lock("");
      active.current = false;
    }
  }
  async function select(id: string, revision?:number) {
    await busy("检查作品", () => bindWork(id,revision));
  }
  async function bindWork(id:string,revision?:number) {
      // Restore a submitted work on a new device before validating the local graph.
      await browserApi().get(id);
      const next = await inspectWork(task, id,revision);
      await linkWork(owner, d, id);
      store(await readAccountData<Progress>(owner, key));
      setWork(next);
      pick(undefined);
  }
  async function edit(node?: string) {
    await busy("打开工作流", async () => {
      await startDelivery(d);
      if (node && dirty) throw Error("请先保存工作流再定位节点。");
      if (selected) choose(selected.caseId);
      report(undefined);
      locate(node);
      page(true);
    });
  }
  // Leave through the editor's navigation blocker. Keep it mounted until the
  // router commits, so the user can save or cancel without losing edits.
  function exit() {
    if (!pending) page(false);
  }
  useEffect(()=>{
    if(canvas)return
    locate(undefined)
    mark(false)
    if(wid)void inspectWork(task,wid).then(setWork).catch(e=>fail(e.message))
  },[canvas])
  async function remember(row: Attempt) {
    return save((p) => ({
      ...p,
      lastFailure:p.lastFailure?.caseId===row.caseId?undefined:p.lastFailure,
      history: [row, ...p.history.filter((a) => a.runId !== row.runId)].sort((a, b) =>
        b.finishedAt.localeCompare(a.finishedAt)
      ),
    }));
  }
  async function prepare(cases:PracticeCase[],confirmedFiles=false) {
    if (pending || uploading || !wid || !cases.length || !canRun) return;
    if(cases&&wid&&!canvas&&work?.pending){
      await busy("检查资源",async()=>{
        const api=browserApi();
        const pack=await api.packageSource(await api.get(wid),false);
        if(packageNeeds(pack).length)configure(pack);
        else setWork(await inspectWork(task,wid));
      });
      return;
    }
    if(cases&&canvas&&work?.pending&&!dirty){fail("请先点击画布中的「配置我的资源」，再运行案例。");return}
    if(cases && !confirmedFiles && cases.some(c=>uploadKeys(d.task.cases.find(original=>original.id===c.id)?.input).length)){
      promptFiles(cases.map(c=>c.id));
      return;
    }
    await busy("准备运行", async () => {
      cases.forEach(c=>checkCase(c.input));
      const run=await linked.prepareRun(wid,cases);
      await startDelivery(d);
      if (!canvas) setWork(await inspectWork(task, wid));
      stopAfterCase.current = false;
      batch(cases.length);
      enqueue(run);
      choose(cases[0].id);
      page(true);
      signal(crypto.randomUUID());
    });
  }
  function stop(message: string) {
    fail(message);
    signal(undefined);
    enqueue(undefined);
  }
  async function finish(id: string, status: string) {
    if (call.current || !launch || !sample || historyRows.some((a) => a.runId === id)) return;
    call.current = true;
    signal(undefined);
    if (status !== "success") {
      if(wid && work)await save(p=>({...p,lastFailure:{workflowId:wid,digest:work.digest,caseId:sample.id,status}})).catch(()=>fail("保存运行状态失败"));
      stop(status === "failed" ? "运行失败，请检查节点后重试。" : "运行已取消。");
      call.current = false;
      return;
    }
    await busy("保留运行结果", async () => {
      const raw = await browserApi().classRun(id, sample.id, ctx);
      await linked.verifyRun(launch);
      if (raw.document.definition.workflowId!==launch.workflowId || !sameInput(raw.input, sample.input))
        throw Error("作品或输入已变更，本次调试不计入任务。");
      const row: Attempt = {
        ...raw,
        outputInputs:launch.context.outputInputs,
        digest: await digest(raw.document.definition, raw.references),
        releaseId:d.releaseId,
      };
      await remember(row);
      setWork({ pending:false, definition: raw.document.definition, digest: row.digest });
      const rest = stopAfterCase.current ? [] : queue.slice(1);
      if (rest.length) {
        enqueue({...launch,cases:rest});
        choose(rest[0].id);
        signal(crypto.randomUUID());
      } else {
        enqueue(undefined);
      }
    });
    call.current = false;
  }
  async function submit() {
    if (!confirm || !progress) return;
    await busy("正在处理", async () => {
      if (confirm === "submit") {
        if (!wid || !artifact || artifact.workflowId!==wid || !linked.actions.canPrepareSubmit) return;
        const {inputs}=linked.submission;
        await verifyPreview(task,artifact,{owner,runs:historyRows,inputs,deliveryId:d.id,releaseId:d.releaseId});
        await submitDelivery(owner,d,artifact,inputs,task.submissionMode==="definition"?undefined:
          await submissionRun(artifact.caseResults ? historyRows : recent,artifact,inputs));
      } else await withdrawDelivery(d,confirm);
      confirming(undefined);
      refresh();
    });
  }
  const all = task.cases.length>0 && (
    <button className="rf-primary" disabled={blocked || !wid || !canRun} onClick={() => void prepare(task.cases)}>
      <Play />
      {work?.pending?"配置我的资源":"运行全部案例"}
    </button>
  );
  const message = error && (
    <div className="rf-warn rf-line" role="alert">
      {error}
      <button aria-label="关闭提示" onClick={() => fail("")}>
        <X />
      </button>
    </div>
  );
  const dialogs = (
    <>
      {setup&&wid&&<WorkflowTransfer api={browserApi()} close={()=>configure(undefined)} request={{
        mode:"configure",pack:setup,complete:true,save:()=>{void busy("更新工作流",async()=>setWork(await inspectWork(task,wid)))}
      }}/>}
      {filePrompt && <WorkflowDialog title="运行" className="wf-run-dialog" showClose={false}
        onClose={()=>{if(!uploading)promptFiles(undefined)}}>
        <div className="wf-schema-form">
          <strong>启动输入</strong>
          {fileInputs.filter((_,i)=>filePrompt.includes(task.cases[i].id))}
        </div>
        <div className="wf-dialog-actions">
          <button type="button" disabled={uploading} onClick={()=>promptFiles(undefined)}>取消</button>
          <button type="button" className="primary" disabled={uploading||task.cases.some(c=>filePrompt.includes(c.id)&&!ready(c.id))}
            onClick={()=>{
              promptFiles(undefined);
              void prepare(task.cases.filter(c=>filePrompt.includes(c.id)),true);
            }}>运行</button>
        </div>
      </WorkflowDialog>}
      {workApi && (
        <Modal title="选择我的工作流" close={() => pick(undefined)}>
          <small>更换后按所选作品的执行版本汇总。历史结果将保留。</small>
          {task.starter && (
            <button
              className="rf-soft"
              disabled={pending}
              onClick={() =>
                void browserApi()
                  .openClassStarter(d.id, task.starter!.root, task.starter!.children)
                  .then((x) => select(x.workflowId))
                  .catch((e) => fail(e.message))
              }
            >
              使用教师预设副本
            </button>
          )}
          <WorkChoices api={workApi} source="portfolio"
            empty={<button onClick={() => nav("/works")}>前往作品库创建工作流</button>}>
            {works => works.map((w) => (
              <button
                key={w.workflowId}
                className="rf-option"
                disabled={pending}
                onClick={() => void select(w.workflowId,w.revision)}
              >
                {w.name}
                <small>{studentWorkMeta(w)}</small>
              </button>
            ))}
          </WorkChoices>
          {message}
        </Modal>
      )}
      {selected && <Modal title="运行详情" close={()=>report(undefined)}>
        <RunSummary run={selected} source={task.cases.find(c=>c.id===selected.caseId)?.name}
          locate={wid===selected.document.definition.workflowId && work?.digest===selected.digest && !d.blocked ? edit : undefined}/>
      </Modal>}
      {history && (
        <Modal title="本机运行历史" close={() => inspect(false)}>
          {historyRows.map((a) => (
            <button
              className="rf-option"
              key={a.runId}
              onClick={() => {
                inspect(false);
                report(a.runId);
              }}
            >
              {task.cases.find((c) => c.id === a.caseId)?.name} · {a.document.definition.name} v
              {a.document.definition.revision}
              <small>{new Date(a.finishedAt).toLocaleString()}</small>
              <span>{a.digest===work?.digest&&a.document.definition.workflowId===wid?"运行成功":"旧版本结果"}</span>
            </button>
          ))}
          {!historyRows.length && <p>运行案例后可查看本机记录。</p>}
        </Modal>
      )}
      {confirm && <PracticeConfirmDialog native busy={pending} onCancel={()=>confirming(undefined)} onConfirm={()=>void submit()}
        {...(confirm==="submit"?{
          title:"提交给老师",kicker:d.className+" · 题面 v"+d.revision+" · 第 "+(d.history.length+1)+" 次提交",
          description:classroomSubmissionLabel(task),cancelLabel:"返回检查",confirmLabel:"确认提交",
          confirmDisabled:!artifact || !linked.actions.canPrepareSubmit,
        }:{
          ...practiceWithdrawConfirmation(d.history.length-d.history.findIndex(row=>row.id===confirm)),
          cancelLabel:"保留提交",confirmLabel:"确认撤回",
        })}>
        {confirm==="submit" && <>
          <SelectedInputs selected={linked.submission.selected} definitionOnly={task.submissionMode==="definition" || task.submissionMode==="results" || task.submissionMode==="proofs"}/>
          {wid&&<WorkPreview id={wid} task={task} selection={{owner,runs:historyRows,inputs:linked.submission.inputs,deliveryId:d.id,releaseId:d.releaseId}} onReady={setArtifact}/>}
        </>}
        {message}
      </PracticeConfirmDialog>}
    </>
  );

  if(launch && (!linked.matches(launch) || wid!==launch.workflowId))return <main className="cw-page">
    <p role="alert">任务或引用版本已失效，请重新选择。</p>
    <button onClick={()=>{stop("");page(false);}}>返回任务</button>
  </main>;
  if (canvas && wid) {
    const saved = current && !dirty && sample ? current : undefined;
    const assessment = saved && {
      runId: saved.runId,
      snapshot: saved,
    };
    return (
      <div className="cw-run-workspace rf-work">
        <WorkflowWorkspace.Provider value={{
          back: `返回${practiceLabel}`,
          rerunCase: canRun && sample && !blocked ? () => void prepare([sample]) : undefined,
          caseName: sample?.name, pending, assessment,
          link: disabled => <TaskLink id={wid} owner={owner} current={d.id} name={task.title} disabled={disabled || pending || dirty}/>,
          badge: <span className="wf-context-caption" role="status">
            {pending ? (loading || "运行中") + (queue.length ? " " + (size - queue.length + 1) + "/" + size : "") :
              !sample ? "自定义调试 · 不计入任务" : dirty ? "修改待保存" : "已运行 " + recent.length + "/" + task.cases.length + " 个案例"}
          </span>,
          notice: message && <div className="rf wf-task-alert">{message}</div>,
          picker: disabled => <select value={selection} aria-label="测试案例" className="wf-case-picker"
            title={sample?.name ?? "自定义调试 · 不计入任务"} disabled={pending || disabled}
            onChange={e => { choose(e.target.value); fail(""); }}>
            {task.cases.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="">自定义调试 · 不计入任务</option>
          </select>,
          actions: sample && (pending ?
            <div className="wf-batch-actions" role="status">
              <span>{loading || "运行中"}{queue.length > 0 && " " + (size - queue.length + 1) + "/" + size}</span>
              {queue.length > 1 && <button disabled={stopAfterCase.current} onClick={() => {
                stopAfterCase.current = true;
                enqueue(item=>item && {...item});
              }}>{stopAfterCase.current ? "已安排停止" : "本例后停止"}</button>}
            </div> :
            <CaseRunButton disabled={blocked || !canRun} run={() => void prepare([sample])} all={() => void prepare(task.cases)}/>),
        }}>
        <WorkflowV2Route
          key={wid + (focus ?? "")}
          ownerId={owner}
          workflowId={wid}
          navigation={null}
          onBack={exit}
          onOpen={(id) => nav("/works/" + id)}
          focus={focus ? { nodeId: focus, graphPath: [] } : undefined}
          launchContext={sample ? { ...ctx, caseId: sample.id, workflowInput: sample.input } : undefined}
          verifyInputs={launch ? () => linked.verifyRun(launch,"launch") : () => linked.verify(wid,"launch")}
          practice={{
            request: sample ? request : undefined,
            onFinish: finish,
            onError: stop,
            onDirty: mark,
            onSaved: () => {
              void inspectWork(task, wid).then(setWork).catch(e => fail(e.message))
            },
          }}
        />
        </WorkflowWorkspace.Provider>
        {dialogs}
      </div>
    );
  }
  return (
    <main className="rf rf-task">
      <header className="rf-line">
        <div className="rf-row">
          <button aria-label="返回课程" onClick={close}>
            <ArrowLeft />
          </button>
          <div>
            <small>
              {task.courseTitle} / {practiceLabel}
            </small>
            <h2>{task.title}</h2>
            <TaskRound delivery={d}/>
          </div>
        </div>
        <button onClick={() => inspect(true)}>
          <History />
          运行历史 · {historyRows.length}
        </button>
      </header>
      <div className="rf-scroll">
        <div className="rf-content">
          {message}
          <PracticeBlock className="rf-warn" delivery={d}/>
          <PracticeOutputs owner={owner} d={d} runs={recent} workflowId={wid} linked={linked} onSelect={async(input,item,body)=>{
            if(body.type==="workflow"){
              const opened=await openOutputWorkflow(d,item.id,body);
              await bindWork(opened.workflowId);
            }
            linked.select(input,item,body);
          }}/>
         {!!linked.missing.length && <p role="status">运行前请选择必需的成果 · {linked.missing.map(link=>link.input).join("、")}</p>}
         {!browserWorkflow && task.cases.length > 0 && <p role="status">{cloudWorkflowDisabledMessage}</p>}
         <AssessedBody canRun={canRun} setup={work?.pending} task={task} recent={recent} blocked={blocked} preset={wid===d.id} hasWork={!!wid}
           workName={work?work.definition.name+" v"+work.definition.revision:progress?"请选择兼容的工作流":"读取作品中…"}
           onChoose={()=>void busy("读取作品", async () => pick(browserApi()))}
            edit={edit} all={all} run={c=>void prepare([c])} report={report}
            stateFor={c=>pending&&sample?.id===c.id?"运行中":progress?.lastFailure?.workflowId===wid&&progress?.lastFailure?.digest===work?.digest&&progress?.lastFailure?.caseId===c.id?(progress.lastFailure.status==="cancelled"?"已取消":"运行失败"):!recent.some(a=>a.caseId===c.id)&&historyRows.some(a=>a.caseId===c.id&&a.document.definition.workflowId===wid)?"旧版本结果":undefined}/>
          {d.latest && (
            <div className="rf-call">
              <h3>教师反馈 · {statusText(d.latest.status, true)}</h3>
              <p>{d.latest.feedback}</p>
            </div>
          )}
          {d.history.length > 0 && (
            <section className="rf-card">
              <h3>提交记录</h3>
              {d.history.map((x, i) => (
                <div className="rf-line" key={x.id}>
                  <span>
                    第 {d.history.length - i} 次 · {x.withdrawn_at ? "已撤回" : statusText(x.status, true)}
                  </span>
                  <div className="rf-row">
                    <button onClick={() => nav(receiptUrl(d.id, x.id), {state:{fromReceiptButton:true}})}>查看提交</button>
                    {deliveryActions(d).canWithdraw(x) && (
                      <button onClick={() => confirming(x.id)}>撤回</button>
                    )}
                  </div>
                </div>
              ))}
            </section>
          )}
        </div>
      </div>
      <footer className="rf-line">
        <div>
          <b>{loading || (work ? "当前作品 · "+work.definition.name+" v"+work.definition.revision : "请选择工作流")}</b>
          <p>{classroomSubmissionLabel(task)}</p>
        </div>
        {d.latest && deliveryActions(d).viewOnly ? (
          <button onClick={() => nav(receiptUrl(d.id, d.latest!.id), {state:{fromReceiptButton:true}})}>查看提交</button>
        ) : (
          <button className="rf-primary" disabled={blocked || !wid || !linked.actions.canPrepareSubmit} onClick={() => void busy("核对提交内容",async()=>{
            await linked.submission.verify(wid);
            setArtifact(undefined);confirming("submit");
          })}>
            <Send />
            {d.history.length ? "重新提交" : "提交作业"}
          </button>
        )}
      </footer>
      {dialogs}
    </main>
  );
}
