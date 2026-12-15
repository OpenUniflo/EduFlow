import { useState, type ReactNode } from "react";
import { AssessedBody, type ResultRow } from "./AssessedBody";
import { Modal, valueSummary } from "./RatingStudio";
import { calculate } from "./assessment";
import type { PracticeTask } from "./model";

// Keep all preview activity in component state. Never launch a workflow or send answers to a model.
export function AssessedPreview({
  task,
  close,
  edition,
  initialRelease,
}: {
  task: PracticeTask;
  close(): void;
  edition: ReactNode;
  initialRelease?: number;
}) {
  const rubric = task.rubric!;
  const [state, simulate] = useState("未运行");
  const [ids, setIds] = useState<string[]>([]);
  const [selected, show] = useState("");
  const [auto, toggle] = useState(rubric.auto);
  const [pendingIds, markPending] = useState<string[]>([]);
  function preset(name: string) {
    simulate(name);
    markPending(name === "评价未完成" ? task.cases.map((c) => c.id) : []);
    setIds(
      task.cases
        .slice(
          0,
          name === "未运行" ? 0 : name === "缺一个案例" ? -1 : undefined,
        )
        .map((c) => c.id),
    );
  }
  const rows: (ResultRow & {selfReview: NonNullable<ResultRow["selfReview"]>})[] = task.cases
    .filter((c) => ids.includes(c.id))
    .map((c) => {
      const pending = pendingIds.includes(c.id);
      const failed = state === "未通过";
      const key = rubric.criteria.find((v) => v.min > 0);
      const marks = pending
        ? []
        : rubric.criteria.map((v) => ({
            id: v.id,
            score: failed && (!key || key.id === v.id) ? 0 : v.max,
            quote: "",
            reason: "演示分数",
            suggestion: "",
          }));
      return {
        caseId: c.id,
        runId: c.id,
        output: "示例输出",
        selfReview: {
          version: 1,
          status: pending ? "pending" : "complete",
          releaseId: "preview",
          caseId: c.id,
          runId: c.id,
          marks,
          ...(!pending && calculate(rubric, marks)),
        },
      };
    });
  const full = rows.length === task.cases.length && !!rows.length;
  const row = rows.find((a) => a.caseId === selected);
  const submitted = state === "已提交";
  return (
    <main className="rf rf-task">
      <header className="rf-line">
        <div>
          <small>学生视角 · 仅演示，不会执行或提交</small>
          <h2>{task.title}</h2>
        </div>
        <div className="rf-row">
          {edition}
          <label>
            模拟进度{" "}
            <select value={state} onChange={(e) => preset(e.target.value)}>
              {[
                "未运行",
                "缺一个案例",
                "未通过",
                "可提交",
                "评价未完成",
                "已提交",
              ].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <button onClick={close}>
            {initialRelease ? "返回班级提交" : "返回课程"}
          </button>
        </div>
      </header>
      <div className="rf-scroll">
        <div className="rf-content">
          {submitted && (
            <div className="rf-call">示例提交已冻结，等待教师验收。</div>
          )}
          <AssessedBody
            task={task}
            recent={rows}
            blocked={submitted}
            preset={rubric.source === "preset"}
            hasWork
            workName={
              task.starter?.root.definition.name ??
              (rubric.source === "preset"
                ? "教师预设工作流 · 示例副本"
                : "学生自选工作流 · 示例")
            }
            onChoose={() => show("choose-workflow")}
            edit={() => show("design-workflow")}
            all={
              <button
                className="rf-primary"
                disabled={submitted || !task.cases.length}
                onClick={() => preset(auto ? "可提交" : "评价未完成")}
              >
                运行全部案例
              </button>
            }
            switchAuto={
              <label className="rf-check">
                <input
                  type="checkbox"
                  checked={auto}
                  onChange={(e) => toggle(e.target.checked)}
                />
                自动评价
              </label>
            }
            run={(c) => {
              const next = Array.from(new Set([...ids, c.id]));
              setIds(next);
              const waiting = auto
                ? pendingIds.filter((id) => id !== c.id)
                : [...pendingIds, c.id];
              markPending(waiting);
              simulate(
                waiting.length
                  ? "评价未完成"
                  : next.length === task.cases.length
                    ? "可提交"
                    : "缺一个案例",
              );
            }}
            report={show}
            retry={(id) => {
              const waiting = pendingIds.filter((x) => x !== id);
              markPending(waiting);
              if (!waiting.length) simulate(full ? "可提交" : "缺一个案例");
            }}
          />
        </div>
      </div>
      <footer className="rf-line">
        <b>
          示例进度 · {rows.length} / {task.cases.length} 个案例
        </b>
        <button
          disabled={!full || submitted}
          className="rf-primary"
          onClick={() => preset("已提交")}
        >
          {submitted ? "已提交 · 待验收" : "模拟提交"}
        </button>
      </footer>
      {selected && (
        <Modal
          title={row ? "示例自评报告" : "工作流说明"}
          close={() => show("")}
        >
          {row ? (
            <>
              <h3>{task.cases.find((c) => c.id === row.caseId)?.name}</h3>
              <p>
                案例输入 ·{" "}
                {valueSummary(
                  task.cases.find((c) => c.id === row.caseId)!.input,
                  task.inputSchema,
                )}
              </p>
              <p>仅演示评分状态，不包含真实输出和参考答案。</p>
              {row.selfReview.status === "pending"
                ? "评价未完成，可以重试。"
                : rubric.criteria.map((c, i) => (
                    <p key={c.id}>
                      {c.name} · {row.selfReview.marks[i]?.score} / {c.max} 分{" "}
                      {c.min > 0 && " · 至少 " + c.min + " 分"}
                    </p>
                  ))}
            </>
          ) : (
            <p>
              学生可选择输入输出兼容的作品并在个人副本上编辑。预览期间不会创建或修改作品。
            </p>
          )}
        </Modal>
      )}
    </main>
  );
}
