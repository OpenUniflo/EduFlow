import {SelectedResults} from "../practice/SelectedResults";
import {SubmittedCases} from "../practice/SubmittedCases";
import {practiceWithdrawConfirmation} from "../practice/practiceModel";
import {deliveryActions,withdrawDelivery} from "./practiceCommands";
import { practiceLabel } from "./labels";
import {PracticeOutputs} from "./PracticeOutputs";
import { TaskRound } from "./TaskRound";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Clock } from "lucide-react";
import { statusText, useClassData } from "./client";
import { AssessedBody, PublicTaskContent } from "./AssessedBody";
import { createEditorV2 } from "@/features/workflow/domain/v2/factory";
import { submittedWorkUrl, receiptUrl } from "./receiptLinks";
import { browserApi } from "./taskReview";
import type { ClassSubmission } from "./SubmittedWorkflow";
import type { PracticeDelivery } from "./model";
import { CaseInput, TaskBrief } from "./PublishPanel";
import { valueSummary, Modal } from "./RatingStudio";

export function ResultTask({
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
  const nav = useNavigate(),
    latest = d.latest!,
    passed = latest.status === "accepted";
  const [confirm, setConfirm] = useState<string>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const receipt = useClassData<ClassSubmission>(
    "own-submission",
    { id: latest.id, delivery: d.id },
    0,
    true,
    owner,
  );
  const results=receipt.data?.submission.selectedResults;
  const artifact=receipt.data?.submission.artifact;
  const runs = receipt.data?.submission.runs;
  const task = receipt.data?.task ?? d.task;
  const inspect = (id?: string) => {
    const run = id ? runs?.find((r) => r.runId === id) : runs?.[0];
    if (run)
      nav(
        submittedWorkUrl(
          run.document.definition.workflowId,
          latest.id,
          run.runId,
        ),
        {
          state: {
            showResult: !!id,
            receiptOrigin: "task",
            fromReceiptButton: true,
          },
        },
      );
  };
  const view = (id: string) =>
    nav(receiptUrl(d.id, id), {
      state: { receiptOrigin: "task", fromReceiptButton: true },
    });
  async function act() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!confirm && passed) {
        const doc = artifact?.pack.root ?? runs?.[0]?.document;
        if (!doc) throw Error("未能读取提交版本，请刷新重试。");
        const copy = await browserApi().openClassStarter(
          crypto.randomUUID(),
          {
            ...doc,
            definition: {
              ...doc.definition,
              name: doc.definition.name.slice(0, 110) + " · 再次练习",
            },
          },
          artifact?.pack.children ?? (runs?.[0]?.references ?? []).map((definition) => ({
            definition,
            editor: createEditorV2(definition),
          })),
        );
        nav("/works/" + copy.workflowId);
      } else {
        if(!confirm)return;
        await withdrawDelivery(d,confirm);
        refresh();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setConfirm(undefined);
      setBusy(false);
    }
  }
  if (!receipt.data || receipt.data.historyOnly) return <main className="cw-page">
    <button onClick={close}>返回课程</button>
    {receipt.data?.historyOnly
      ? <button onClick={()=>view(latest.id)}>仅可查看本人提交和评价</button>
      : <p role={receipt.error ? "alert" : "status"}>{receipt.error ?? "正在核对提交权限…"}</p>}
  </main>;
  return (
    <main className="rf rf-task">
      <header className="rf-line">
        <div className="rf-row">
          <button aria-label="返回课程" onClick={close}>
            <ArrowLeft />
          </button>
          <div>
            <small>
              {d.task.courseTitle} / {practiceLabel}
            </small>
            <h2>{d.task.title}</h2>
            <TaskRound delivery={d}/>
          </div>
        </div>
        <button disabled={!results && !artifact && !runs?.length} onClick={() => view(latest.id)}>
          提交快照 · {results?"v"+results.revision:artifact?"v"+artifact.revision:runs?.length ?? "…"}
        </button>
      </header>
      <div className="rf-scroll">
        <div className="rf-content">
          <PracticeOutputs owner={owner} d={d}/>
          {(receipt.error || error) && (
            <p role="alert">{error || receipt.error}</p>
          )}
          {!artifact && !runs && !receipt.error && <p role="status">正在读取提交版本…</p>}
          {results ? <><PublicTaskContent task={task}/><article className="rf-card"><SelectedResults receipt={results}/></article></> : artifact ? <><PublicTaskContent task={task}/><section className="rf-card"><h3>{artifact.pack.root.definition.name} · v{artifact.revision}</h3>
            <p>{artifact.pack.root.definition.nodes.length} 个节点 · 已冻结作品，未提交个人输入和运行结果。</p>
            <SubmittedCases rows={artifact.caseResults}/>
            <button onClick={()=>view(latest.id)}>查看画布</button></section></> : (task.guidance??task.rubric) ? (
            runs?.length ? (
              <AssessedBody
                task={task}
                recent={runs}
                frozen={{ runs, view: inspect }}
                blocked
                hasWork
                preset={false}
                workName={
                  runs[0].document.definition.name +
                  " v" +
                  runs[0].document.definition.revision
                }
                onChoose={inspect}
                edit={inspect}
                all={null}
                run={() => inspect()}
                report={inspect}
              />
            ) : null
          ) : (
            <>
              {" "}
              <section className="rf-card">
                <h3>已提交的成果</h3>
                {!runs && !receipt.error && (
                  <p role="status">正在读取已提交版本…</p>
                )}
                {runs?.map((run) => (
                  <details className="wf-receipt" key={run.runId}>
                    <summary>
                      {task.cases.find((x) => x.id === run.caseId)?.name} ·{" "}
                      {run.document.definition.name} v
                      {run.document.definition.revision}
                    </summary>
                    <CaseInput
                      example={
                        task.cases.find((c) => c.id === run.caseId)?.input
                      }
                      input={run.input}
                      schema={task.inputSchema}
                    />
                    <h4>工作流输出</h4>
                    <p>{valueSummary(run.output, task.outputSchema)}</p>
                  </details>
                ))}
              </section>
              <details className="rf-card">
                <summary>任务说明与参考资料</summary>
                <TaskBrief task={task} />
              </details>
            </>
          )}
          <section className="rf-call">
            <h3 className="rf-row">
              {passed ? <CheckCircle2 /> : <Clock />}
              {statusText(latest.status, true)}
            </h3>
            {latest.feedback && <p>{latest.feedback}</p>}
            <small>
              {new Date(latest.created_at).toLocaleString()} · 已提交{" "}
              {artifact ? "工作流作品" : typeof latest.metrics.cases === "number" ? latest.metrics.cases + " 个案例" : ""}
            </small>
          </section>
          <section className="rf-card">
            <h3>提交记录</h3>
            {d.history.map((h, i) => (
              <div key={h.id} className="rf-line">
                <span>
                  第 {d.history.length - i} 次 ·{" "}
                  {h.withdrawn_at ? "已撤回" : statusText(h.status, true)}
                </span>
                {h.id === latest.id ? (
                  <small>当前版本</small>
                ) : (
                  <button onClick={() => view(h.id)}>查看提交</button>
                )}
                {(passed || h.id!==latest.id) && deliveryActions(d).canWithdraw(h) &&
                  <button disabled={busy} onClick={()=>setConfirm(h.id)}>撤回提交</button>}
              </div>
            ))}
          </section>
        </div>
      </div>
      <footer className="rf-line">
        <button
          disabled={busy || (passed && !artifact && !runs?.length)}
          onClick={() => (passed ? void act() : setConfirm(latest.id))}
        >
          {passed ? "再次练习" : "撤回"}
        </button>
        <button className="rf-primary" onClick={() => view(latest.id)}>
          {passed ? "查看成果" : "查看提交"}
        </button>
      </footer>
      {confirm && (
        <Modal
          title={practiceWithdrawConfirmation().title}
          close={() => setConfirm(undefined)}
          footer={
            <button disabled={busy} onClick={() => void act()}>
              确认撤回
            </button>
          }
        >
          第 {d.history.length-d.history.findIndex(h=>h.id===confirm)} 次 · {practiceWithdrawConfirmation().description}
        </Modal>
      )}
    </main>
  );
}
