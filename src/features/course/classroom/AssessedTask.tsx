import { BrowserModelProviders } from "@/features/workflow/browser/BrowserModelProviders";
import { WorkflowTransfer } from "@/features/workflow/editor/v2/WorkflowTransfer";
import { type WorkflowPackage, packageNeeds } from "@/features/workflow/domain/v2/workflowPackage";
import { TaskRound } from "./TaskRound";
import { WorkflowDialog } from "@/features/workflow/editor/v2/WorkflowDialog";
import {uploadKeys} from "@/features/workflow/domain/v2/files";
import {useCaseFiles,checkCase,SubmissionFiles} from "./CaseFiles";
import { CaseRunButton, WorkflowWorkspace } from "@/features/workflow/editor/v2/WorkflowWorkspace";
import { latestCaseAttempts } from "./practicePresentation";
import { useEffect, useState, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { History, ArrowLeft, Play, Send, X } from "lucide-react";
import { WorkflowV2Route } from "@/features/workflow/pages/WorkflowV2Entry";
import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import { receiptUrl } from "./receiptLinks";
import { loadStudentWorks, studentWorkMeta } from "./studentWorks";
import { Modal } from "./RatingStudio";
import { TaskLink, linkWork } from "./TaskLink";
import { Evidence, Grade, ReviewReport } from "./ReviewReport";
import {AssessedBody} from "./AssessedBody";
import {
  browserApi,
  category,
  digest,
  evaluate,
  personalModel,
  inspectWork,
  type Attempt,
  type Progress,
} from "./taskReview";
import { classRequest, statusText } from "./client";
import { sameInput, type PracticeDelivery, type PracticeCase } from "./model";
import type { WorkflowSummaryV2 } from "@/features/workflow/domain/v2/types";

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
  const {task,ui:fileInputs,uploading,ready}=useCaseFiles(owner,d),
    r = task.rubric!,
    key = category(d);
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const [progress, store] = useState<Progress>();
  const [setup,configure]=useState<WorkflowPackage>();
  const [work, setWork] = useState<Awaited<ReturnType<typeof inspectWork>>>();
  const [filePrompt,promptFiles]=useState<string[]>();
  const [selection, choose] = useState(task.cases[0].id);
  const [queue, enqueue] = useState<PracticeCase[]>([]);
  const [request, signal] = useState<string>();
  const [modelSetup, setModelSetup] = useState<Attempt>();
  const [error, fail] = useState("");
  const [loading, lock] = useState("");
  const [consent, ask] = useState<{
    model: Awaited<ReturnType<typeof personalModel>>;
    cases?: PracticeCase[];
    run?: Attempt;
  }>();
  const [works, pick] = useState<WorkflowSummaryV2[]>();
  const stopAfterCase = useRef(false);
  const [detail, report] = useState<string>();
  const [history, inspect] = useState(false);
  const [confirm, confirming] = useState<string>();
  const [focus, locate] = useState<string>();
  const [dirty, mark] = useState(false);
  const [size, batch] = useState(0);
  const active = useRef(false);
  const call = useRef(false);
  const canvas = params.get("canvas") === "1";
  const auto = progress?.auto ?? r.auto;
  const ai = r.criteria.some((c) => c.method === "ai");
  const pending = loading !== "" || queue.length > 0;
  const blocked = uploading||pending || !progress || !!d.blocked;
  const historyRows = progress?.history ?? [];
  const recent = latestCaseAttempts(historyRows, task.cases, d.releaseId, work).filter(row=>sameInput(row.input,task.cases.find(c=>c.id===row.caseId)?.input));
  const current = recent.find((a) => a.caseId === selection);
  const sample = task.cases.find((c) => c.id === selection);
  const selected = historyRows.find((a) => a.runId === detail);
  const full = recent.length === task.cases.length;
  const incomplete = recent.filter((a) => a.selfReview.status === "pending").length;
  const wid = work?.definition.workflowId;
  const ctx = {
    deliveryId: d.id,
    releaseId: d.releaseId,
    rubricVersion: 1,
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
      if (!data && !d.blocked && r.source === "preset" && task.starter) {
        const opened = await browserApi().openClassStarter(d.id, task.starter.root, task.starter.children);
        if (!alive) return;
        await linkWork(owner, d, opened.workflowId);
        data = await readAccountData<Progress>(owner, key);
      }
      if (!alive) return;
      store(data ?? { history: [] });
      if (data?.workflowId) {
        const loaded = await inspectWork(task, data.workflowId);
        if (alive) {
          setWork(loaded);
          if (canvas && !d.started) await classRequest("start", { id: d.id }, { releaseId: d.releaseId });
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
      enqueue([]);
      signal(undefined);
    } finally {
      lock("");
      active.current = false;
    }
  }
  async function select(id: string) {
    await busy("检查作品", async () => {
      // Restore a submitted work on a new device before validating the local graph.
      await browserApi().get(id);
      const next = await inspectWork(task, id);
      await linkWork(owner, d, id);
      store(await readAccountData<Progress>(owner, key));
      setWork(next);
      pick(undefined);
    });
  }
  async function edit(node?: string) {
    await busy("打开工作流", async () => {
      await classRequest("start", { id: d.id }, { releaseId: d.releaseId });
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
      requestId: undefined,
      history: [row, ...p.history.filter((a) => a.runId !== row.runId)].sort((a, b) =>
        b.finishedAt.localeCompare(a.finishedAt)
      ),
    }));
  }
  async function grade(run: Attempt, permission?: string) {
    lock("正在评价");
    const result = await evaluate(owner, d, run, permission);
    await remember(result);
  }
  async function prepare(
    cases?: PracticeCase[],
    run?: Attempt,
    permission = progress?.consent,
    manual = false,
    confirmedFiles = false
  ) {
    if (pending || uploading) return;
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
      cases?.forEach(c=>checkCase(c.input));
      if (cases) await classRequest("start", { id: d.id }, { releaseId: d.releaseId });
      if (ai && (run || auto) && !manual) {
        try {
          const model = await personalModel(owner);
          setModelSetup(undefined);
          if (permission !== model.key) {
            ask({ model, run, cases });
            return;
          }
        } catch {
          if (run) {
            if (modelSetup) fail("无法使用默认模型。请检查模型配置并选择「设为默认」。");
            setModelSetup(run);
            return;
          }
          fail("自评需要默认模型。可以先运行，再到「评价」设置。");
        }
      }
      if (run) {
        await grade(run, permission);
        return;
      }
      if (!cases?.length || !wid) return;
      if (!canvas) setWork(await inspectWork(task, wid));
      stopAfterCase.current = false;
      batch(cases.length);
      enqueue(cases);
      choose(cases[0].id);
      page(true);
      signal(crypto.randomUUID());
    });
  }
  function stop(message: string) {
    fail(message);
    signal(undefined);
    enqueue([]);
  }
  async function finish(id: string, status: string) {
    if (call.current || !sample || historyRows.some((a) => a.runId === id)) return;
    call.current = true;
    signal(undefined);
    if (status !== "success") {
      stop(status === "failed" ? "运行失败，请检查节点后重试。" : "运行已取消。");
      call.current = false;
      return;
    }
    await busy("保留运行结果", async () => {
      const raw = await browserApi().classRun(id, sample.id, ctx);
      if (!sameInput(raw.input, sample.input)) throw Error("输入已变更，本次调试不计入任务。");
      const row: Attempt = {
        ...raw,
        digest: await digest(raw.document.definition, raw.references),
        selfReview: {
          status: "pending",
          version: 1,
          caseId: sample.id,
          marks: [],
          releaseId: d.releaseId,
          runId: id,
        },
      };
      const stored = await remember(row);
      setWork({ pending:false, definition: raw.document.definition, digest: row.digest });
      if (stored.auto ?? r.auto) {
        try {
          await grade(row, stored.consent);
        } catch (e) {
          fail((e as Error).message);
        }
      }
      const rest = stopAfterCase.current ? [] : queue.slice(1);
      if (rest.length) {
        enqueue(rest);
        choose(rest[0].id);
        signal(crypto.randomUUID());
      } else {
        enqueue([]);
      }
    });
    call.current = false;
  }
  async function submit() {
    if (!confirm || !progress) return;
    await busy("正在处理", async () => {
      if (confirm === "submit") {
        if (!wid || !full || d.blocked) return;
        if ((await inspectWork(task, wid)).digest !== work.digest)
          throw Error("工作流有新版本，请返回任务并重新运行。");
        const p = await save((x) => ({ ...x, requestId: x.requestId ?? crypto.randomUUID() }));
        await classRequest(
          "submit",
          { id: d.id },
          {
            releaseId: d.releaseId,
            requestId: p.requestId,
            runs: recent.map((row) => {
              const { digest: hash, ...run } = row;
              void hash;
              return run;
            }),
          }
        );
      } else await classRequest("withdraw", {}, { id: confirm, source: "panel" });
      await save((p) => ({ ...p, requestId: undefined }));
      confirming(undefined);
      refresh();
    });
  }
  const switchAuto = (
    <label className="rf-check">
      <input
        type="checkbox"
        checked={auto}
        disabled={pending}
        onChange={() => void save((p) => ({ ...p, auto: !auto }))}
      />
      自动评价
    </label>
  );
  const all = (
    <button className="rf-primary" disabled={blocked || !wid} onClick={() => void prepare(task.cases)}>
      <Play />
      {work?.pending?"配置我的资源":"运行全部案例"}
    </button>
  );
  const message = !modelSetup && error && (
    <div className="rf-warn rf-line" role="alert">
      {error}
      <button aria-label="关闭提示" onClick={() => fail("")}>
        <X />
      </button>
    </div>
  );
  const dialogs = (
    <>
      {modelSetup && (
        <WorkflowDialog title="设置评价模型" className="wf-transfer rf-model-setup"
          error={error} onClose={() => { fail(""); setModelSetup(undefined); }}>
          <div className="wt-content">
            <p>自评使用本机默认模型。如未选择，请点击「设为默认」。重试评价会沿用本次结果，无需重新运行。</p>
            <BrowserModelProviders onChanged={() => fail("")} onClose={() => setModelSetup(undefined)} />
          </div>
          <footer>
            <button type="button" className="primary" disabled={pending} onClick={() => {
              void prepare(undefined, modelSetup);
            }}>重试评价</button>
          </footer>
        </WorkflowDialog>
      )}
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
              void prepare(task.cases.filter(c=>filePrompt.includes(c.id)),undefined,progress?.consent,false,true);
            }}>运行</button>
        </div>
      </WorkflowDialog>}
      {works && (
        <Modal title="选择我的工作流" close={() => pick(undefined)}>
          <small>更换后按所选作品的执行版本汇总。历史报告将保留。</small>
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
          {works.map((w) => (
            <button
              key={w.workflowId}
              className="rf-option"
              disabled={pending}
              onClick={() => void select(w.workflowId)}
            >
              {w.name}
              <small>{studentWorkMeta(w)}</small>
            </button>
          ))}
          {!works.length && <button onClick={() => nav("/works")}>前往作品库创建工作流</button>}
          {message}
        </Modal>
      )}
      {consent && (
        <Modal
          title="使用个人模型评价"
          close={() => ask(undefined)}
          footer={
            <>
              {consent.cases && (
                <button
                  onClick={async () => {
                    await save((p) => ({ ...p, auto: false }));
                    ask(undefined);
                    void prepare(consent.cases, undefined, undefined, true, true);
                  }}
                >
                  仅运行
                </button>
              )}
              <button
                className="rf-primary"
                onClick={async () => {
                  await save((p) => ({ ...p, consent: consent.model.key }));
                  ask(undefined);
                  void prepare(consent.cases, consent.run, consent.model.key,false,true);
                }}
              >
                确认并评价
              </button>
            </>
          }
        >
          <h3>
            {consent.model.name} · {consent.model.provider}
          </h3>
          <p>
            「{task.title}」预计调用 {consent.cases?.length ?? 1} 次，费用按个人模型服务计收。
          </p>
          <p>
            将向该模型发送公开题目、评分说明、案例输入及评分所需的输出。请确认其中没有个人隐私。私有答案不会发送。
          </p>
          <small>确认对当前任务版本和模型生效。可在任务中关闭自动评价。</small>
        </Modal>
      )}
      {selected && (
        <ReviewReport
          task={d.task}
          run={selected}
          history={historyRows}
          close={() => report(undefined)}
          edit={wid && !d.blocked ? edit : undefined}
          busy={pending}
          retry={() => {
            report(undefined);
            void prepare(undefined, selected);
          }}
        />
      )}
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
              <Grade run={a} />
            </button>
          ))}
          {!historyRows.length && <p>运行案例后可查看评分与历次对比。</p>}
        </Modal>
      )}
      {confirm && (
        <Modal
          title={confirm === "submit" ? "提交给老师" : "撤回本次提交"}
          close={() => confirming(undefined)}
          footer={
            <button className="rf-primary" disabled={pending} onClick={submit}>
              {confirm === "submit" ? "确认提交" : "确认撤回"}
            </button>
          }
        >
          {confirm === "submit" ? (
            <>
              <h3>
                {work?.definition.name} · {recent.length} 个案例
              </h3>
              <SubmissionFiles runs={recent}/>
              {recent.map((a) => (
                <div className="rf-line" key={a.caseId}>
                  {task.cases.find((c) => c.id === a.caseId)?.name}
                  <Grade run={a} />
                </div>
              ))}
              {incomplete > 0 && <p className="rf-warn">{incomplete} 项评价未完成，仍可交给老师。</p>}
              <p>
                提交当前执行版本的工作流快照、运行记录和学生自评。后续修改不影响本次提交。成绩由老师最终确认。
              </p>
            </>
          ) : (
            <p>保留历史报告，撤回后可以修改并重新提交。</p>
          )}
          {message}
        </Modal>
      )}
    </>
  );

  if (canvas && wid) {
    const saved = current && !dirty && sample ? current : undefined;
    const assessment = saved && {
      runId: saved.runId,
      snapshot: saved,
      content: <div className="rf wf-task-report">
        <h3>{sample?.name ?? task.title} · 本例自评</h3>
        <Evidence run={saved} task={d.task} edit={edit}/>
        {switchAuto}
        <div className="rf-row">
          {saved.selfReview.status === "pending" && (
            <button className="rf-primary" disabled={pending} onClick={() => void prepare(undefined, saved)}>重试评价</button>
          )}
          {ai && saved.selfReview.status === "pending" && (
            <button disabled={pending} onClick={() => { fail(""); setModelSetup(saved); }}>设置评价模型</button>
          )}
          <button className="rf-soft" onClick={() => report(saved.runId)}>完整报告与对比</button>
          <button onClick={exit} disabled={pending}>查看任务</button>
        </div>
      </div>
    };
    return (
      <div className="cw-run-workspace rf-work">
        <WorkflowWorkspace.Provider value={{
          back: "返回动手任务",
          rerunCase: sample && !blocked ? () => void prepare([sample]) : undefined,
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
                enqueue(list => [...list]);
              }}>{stopAfterCase.current ? "已安排停止" : "本例后停止"}</button>}
            </div> :
            <CaseRunButton disabled={blocked} run={() => void prepare([sample])} all={() => void prepare(task.cases)}/>),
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
              {task.courseTitle} / 动手任务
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
          {d.blocked && <p className="rf-warn">{d.blocked}</p>}
         <AssessedBody setup={work?.pending} task={task} recent={recent} blocked={blocked} preset={wid===d.id} hasWork={!!wid}
           workName={work?work.definition.name+" v"+work.definition.revision:progress?"请选择兼容的工作流":"读取作品中…"}
           onChoose={()=>void busy("读取作品", async () => pick((await loadStudentWorks(browserApi())).items))}
           edit={edit} all={all} switchAuto={switchAuto} run={c=>void prepare([c])} report={report}
           retry={id=>{const a=recent.find(x=>x.runId===id); if(a)void prepare(undefined,a)}}/>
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
                    <button onClick={() => nav(receiptUrl(d.id, x.id))}>查看提交</button>
                    {!x.withdrawn_at && x.status === "submitted" && (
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
          <b>{loading || "本版已运行 " + recent.length + " / " + task.cases.length + " 个案例"}</b>
          <p>
            {full
              ? incomplete
                ? "评价未完成，仍可交给老师。"
                : "提交时附带自评报告，由老师最终验收。"
              : "待运行 · " +
                task.cases
                  .filter((c) => !recent.some((x) => x.caseId === c.id))
                  .map((c) => c.name)
                  .join("、")}
          </p>
        </div>
        {d.latest && d.latest.status !== "needs_revision" ? (
          <button onClick={() => nav(receiptUrl(d.id, d.latest!.id))}>查看提交</button>
        ) : (
          <button className="rf-primary" disabled={blocked || !full} onClick={() => confirming("submit")}>
            <Send />
            {d.history.length ? "重新提交" : "提交作业"}
          </button>
        )}
      </footer>
      {dialogs}
    </main>
  );
}
