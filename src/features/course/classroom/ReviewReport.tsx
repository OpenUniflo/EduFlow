import {uploadKeys} from "@/features/workflow/domain/v2/files";
import {FileList} from "@/features/workflow/editor/v2/FileInput";
import { useState } from "react";
import { LocateFixed, ChevronDown, History } from "lucide-react";
import { Modal, valueSummary } from "./RatingStudio";
import { RunSummary } from "./FrozenRunViewer";
import { percent } from "./assessment";
import type { PracticeRun, PracticeTask } from "./model";

export function verdict(pass?: boolean | null) {
  return pass == null ? "评价未完成" : pass ? "通过" : "未通过";
}
export function Grade({ run }: { run: Pick<PracticeRun,"selfReview"> }) {
  const m = run.selfReview;
  return (
    <span className="rf-grade" data-ok={m?.passed}>
      {m?.score != null && m.score + " 分 · "}
      {verdict(m?.passed)}
    </span>
  );
}
function sourceOf(run: PracticeRun, field: string) {
  const def = run.document.definition;
  const binding = def.outputBindings[field];
  if (!binding || binding.source !== "state" || !/^\/[^/]+$/.test(binding.pointer)) return;
  const key = binding.pointer.slice(1).replace(/~1/g, "/").replace(/~0/g, "~");
  const writers = def.nodes.filter(
    (n) =>
      Object.values(n.writes).some((ptr) => ptr === binding.pointer || ptr === key) &&
      run.steps.some((s) => s.nodeId === n.id)
  );
  if (writers.length === 1) return writers[0];
}
type Props = { task: PracticeTask; run: PracticeRun; edit?: (node?: string) => void };
export function Evidence({ task, run, edit }: Props) {
  const r = task.rubric,
    m = run.selfReview;
  if (!m || !r) return null;
  const list = r.criteria
    .map((c) => ({ c, mark: m.marks.find((x) => x.id === c.id) }))
    .sort((a, b) => {
      const blockedA = (a.mark?.score ?? 0) < a.c.min;
      const blockedB = (b.mark?.score ?? 0) < b.c.min;
      return Number(blockedB) - Number(blockedA) || (a.mark?.score ?? 0) / a.c.max - (b.mark?.score ?? 0) / b.c.max;
    });
  return (
    <section className="rf rf-evidence">
      <div className="rf-line">
        <h3>学生自评</h3>
        <Grade run={run} />
      </div>
      <small>
        {m.model ?? (m.status === "pending" ? "尚未完成" : "规则核对")}
        {m.tokens != null && " · 评价用量 " + m.tokens + " Token"} · {uploadKeys(task.cases.find(c=>c.id===run.caseId)?.input).length ? "学生提供输入，结果仅供参考，由教师对照输入定评。" : "仅供参考，最终以教师验收为准"}
      </small>
      {list.map(({ c, mark }) => {
        const node = sourceOf(run, c.field);
        return (
          <details key={run.runId + c.id} open={!!mark && mark.score < c.max}>
            <summary>
              <b>{c.name}</b>
              <span className="rf-bar">
                <i style={{ width: (100 * (mark?.score ?? 0)) / c.max + "%" }} />
              </span>
              <b>
                {mark?.score ?? "—"}/{c.max}
              </b>
              <ChevronDown />
            </summary>
            {c.min > 0 && (
              <strong className={mark && mark.score < c.min ? "rf-warn" : ""}>最低要求 {c.min} 分</strong>
            )}
            <p>{c.description}</p>
            {mark && (
              <>
                {mark.quote && <blockquote>{mark.quote}</blockquote>}
                <p>{mark.reason}</p>
                {mark.suggestion && <p className="rf-call">{mark.suggestion}</p>}
              </>
            )}
            {edit && node && (
              <button className="rf-soft" onClick={() => edit(node.id)}>
                <LocateFixed />
                定位到{node.label}
              </button>
            )}
          </details>
        );
      })}
    </section>
  );
}
export function ReviewReport({
  task,
  run,
  history,
  close,
  edit,
  retry,
  busy,
}: Props & { history: PracticeRun[]; close: () => void; retry?: () => void; busy: boolean }) {
  const ex = task.cases.find((c) => c.id === run.caseId)!;
  const records = history.filter((a) => a.caseId === run.caseId);
  const n = records.findIndex((a) => a.runId === run.runId);
  const others = records.filter((a) => a.runId !== run.runId);
  const [against, compare] = useState((records[n + 1] ?? others[0])?.runId);
  const prev = others.find((a) => a.runId === against);
  const m = run.selfReview!;
  const diff =
    m.score != null && prev?.selfReview?.score != null ? percent(m.score - prev.selfReview.score) : null;
  return (
    <Modal
      title={ex.name + " · 第 " + (records.length - n) + " 次"}
      close={close}
      footer={
        <>
          <button onClick={close}>关闭</button>
          {retry && m.status === "pending" && (
            <button disabled={busy} onClick={retry}>
              重试评价
            </button>
          )}
          {edit && (
            <button className="rf-primary" disabled={busy} onClick={() => edit()}>
              修改当前工作流
            </button>
          )}
        </>
      }
    >
      <RunSummary run={run}
        input={<><FileList value={run.input}/><p>{valueSummary(run.input, task.inputSchema)}</p></>}
        review={<>
      <div className="rf-call">
        <div className="rf-line">
          <h3>
            {run.document.definition.name} v{run.document.definition.revision}
          </h3>
          <Grade run={run} />
        </div>
        {m.passed === false && (
          <p>
            {task
              .rubric!.criteria.filter((c) => (m.marks.find((a) => a.id === c.id)?.score ?? 0) < c.min)
              .map((c) => c.name + " 未达到最低 " + c.min + " 分。")
              .join("") || "未达到及格线 " + task.rubric!.cutoff + " 分。"}
          </p>
        )}
        <small>
          {new Date(run.finishedAt).toLocaleString()}{" "}
          {diff != null &&
            (diff === 0 ? " · 与对比记录持平" : " · 较对比记录 " + (diff > 0 ? "+" : "") + diff + " 分")}
        </small>
      </div>
      <Evidence task={task} run={run} edit={edit} />
      {prev && (
        <details>
          <summary>
            <History />
            同案例对比
            <ChevronDown />
          </summary>
          <select aria-label="选择对比记录" value={against} onChange={(e) => compare(e.target.value)}>
            {others.map((x) => (
              <option key={x.runId} value={x.runId}>
                第 {records.length - records.indexOf(x)} 次 · v{x.document.definition.revision} ·{" "}
                {x.selfReview?.score ?? "待评"} 分
              </option>
            ))}
          </select>
          {task.rubric!.criteria.map((c) => (
            <div key={c.id} className="rf-line">
              <span>{c.name}</span>
              <b>
                {prev.selfReview?.marks.find((x) => x.id === c.id)?.score ?? "—"} →{" "}
                {m.marks.find((x) => x.id === c.id)?.score ?? "—"}
              </b>
            </div>
          ))}
        </details>
      )}
      </>}/>
    </Modal>
  );
}
