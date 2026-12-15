import { useEffect, useState } from "react";
import { workflowApiV2 } from "../../application/v2/useWorkflowV2Controller";
import { refs, obj } from "../../domain/v2/files";
import type { WorkflowRunV2 } from "../../domain/v2/types";
import {
  formatRunDuration,
  runElapsed,
  runInputSummary,
} from "../../domain/v2/runSummary";
import { runStatusLabels } from "./executionObservation";
import { reusableRunInput } from "./runInputReuse";
import { WorkflowDialog } from "./WorkflowDialog";

export const runFiles = (r: WorkflowRunV2) =>
  refs(reusableRunInput(r).input)
    .map((f) => f.name)
    .join("、");
const display = (v: unknown) =>
  v === undefined
    ? "—"
    : refs(v).length
      ? refs(v)
          .map((f) => f.name)
          .join("、")
      : typeof v === "string"
        ? v
        : JSON.stringify(v);
export const outputPreview = (r: WorkflowRunV2) =>
  Object.entries(obj(r.output))
    .filter(([, v]) => typeof v !== "object")
    .slice(0, 3)
    .map(([k, v]) => k + " " + display(v))
    .join(" · ")
    .slice(0, 120);
function useTrace(id: string) {
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [trace, set] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    set({});
    setTitles({});
    void Promise.all([workflowApiV2.runSnapshot(id), workflowApiV2.steps(id)])
      .then(([snap, steps]) => {
        if (!live) return;
        setTitles(
          Object.fromEntries(
            Object.entries(obj(snap.definition.outputSchema.properties)).map(
              ([k, v]) => ["结果 · " + k, String(obj(v).title || k)],
            ),
          ),
        );
        const nodes = new Map(snap.definition.nodes.map((n) => [n.id, n]));
        const route: string[] = [],
          models = new Set<string>(),
          tools = new Set<string>(),
          issues: string[] = [];
        for (const s of steps.items) {
          const n = nodes.get(s.nodeId);
          const label = n?.label || s.nodeId;
          route.push(label);
          if (n?.type === "core.tool") tools.add(label);
          if (s.modelUsage?.model) models.add(s.modelUsage.model);
          if (s.recovery)
            issues.push(
              label +
                " · " +
                s.recovery.message +
                (s.recovery.mode === "failure"
                  ? " → 失败分支"
                  : " → 已记录不可用"),
            );
          else if (s.error) issues.push(label + " · " + s.error.code);
        }
        set({
          执行路径: route.join(" → ") || "无步骤",
          模型: [...models].join("、") || "—",
          工具节点: [...tools].join("、") || "—",
          异常处理: issues.join("、") || "无",
        });
      })
      .catch(() => {
        if (live) set({ 执行路径: "快照不可用" });
      });
    return () => {
      live = false;
    };
  }, [id]);
  return { trace, titles };
}
export function CompareRuns({
  runs,
  close,
}: {
  runs: WorkflowRunV2[];
  close: () => void;
}) {
  const [pair, choose] = useState([runs[1].runId, runs[0].runId]);
  const traces = [useTrace(pair[0]), useTrace(pair[1])];
  const selected = pair.map((id) => runs.find((r) => r.runId === id));
  const rows = selected.map(
    (r, i): Record<string, string> =>
      r
        ? {
            输入: runFiles(r) || runInputSummary(r, 120),
            状态: runStatusLabels[r.status],
            版本: String(r.revision),
            耗时: formatRunDuration(runElapsed(r)) || "—",

            ...Object.fromEntries(
              Object.entries(obj(r.output)).map(([k, v]) => [
                "结果 · " + k,
                display(v),
              ]),
            ),
            ...(r.output !== undefined && !Object.keys(obj(r.output)).length
              ? { 结果: display(r.output) }
              : {}),
            执行路径: "正在读取…",
            ...traces[i].trace,
          }
        : { 状态: "记录已过期" },
  );
  return (
    <WorkflowDialog
      className="wf-transfer wf-compare-dialog"
      title="对比运行"
      onClose={close}
    >
      <div className="wt-content wf-compare">
        <div>
          {pair.map((v, i) => (
            <label key={i}>
              {i ? "对照记录" : "基准记录"}
              <select
                value={v}
                onChange={(e) =>
                  choose(pair.map((p, j) => (i === j ? e.target.value : p)))
                }
              >
                {runs.map((r) => (
                  <option
                    key={r.runId}
                    value={r.runId}
                    disabled={pair[1 - i] === r.runId}
                  >
                    {new Date(r.createdAt).toLocaleString()} ·{" "}
                    {runFiles(r) || runInputSummary(r, 36)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        {[...new Set(rows.flatMap((row) => Object.keys(row)))].map((key) => (
          <section key={key}>
            <strong>
              {traces[1].titles[key] ?? traces[0].titles[key] ?? key}
              {rows[0][key] !== rows[1][key] && <small>有变化</small>}
            </strong>
            <div>
              {rows.map((r, i) => (
                <span key={i}>
                  {(r[key] ?? "—").slice(0, 1500)}
                  {r[key]?.length > 1500 ? "…" : ""}
                </span>
              ))}
            </div>
          </section>
        ))}
      </div>
    </WorkflowDialog>
  );
}
