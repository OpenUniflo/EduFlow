import type {
  JsonValue, WorkflowDefinitionV2, WorkflowEvaluation, WorkflowEvaluationConfig, WorkflowEvaluationDimension,
  WorkflowEvaluationReport, WorkflowRunV2, WorkflowStepV2,
} from "../domain/v2/types";
import { validateSchemaValue } from "../domain/v2/validation";
import { workflowReferenceInNode } from "../domain/v2/workflowReferences";
import { browserStepEvents } from "./browserStepTrace";
import { containsBrowserRunSecret } from "./browserRunInput";

const promptVersion = "browser-1";
const success = (step: WorkflowStepV2) => step.status === "success" || step.status === "completed";
const terminal = new Set(["success", "failed", "cancelled", "continued"]);
const safeLabel = (value: string) => containsBrowserRunSecret(value) ? "本机步骤" : value.slice(0, 120);

export function browserRunEvaluation(entry: {
  run: WorkflowRunV2;
  snapshot: { definition: WorkflowDefinitionV2 };
  steps: WorkflowStepV2[];
  definitions?: Record<string, WorkflowDefinitionV2>;
  evaluationConfig?: WorkflowEvaluationConfig;
}): WorkflowEvaluation | undefined {
  const { run, steps, evaluationConfig } = entry;
  if (!terminal.has(run.status)) return undefined;
  const { definition } = entry.snapshot;
  const completed = run.status === "success";
  const failed = run.status === "failed";
  const schema = completed && run.output !== undefined ? validateSchemaValue(definition.outputSchema, run.output) : undefined;
  const failedSteps = steps.filter(step => !success(step));
  const stepRecords = steps.map(step => {
    let graph = definition;
    for (const id of step.graphPath ?? []) {
      const parent = graph.nodes.find(node => node.id === id);
      if (!parent) return { step, node: undefined };
      const reference = workflowReferenceInNode(parent);
      const target = reference && entry.definitions?.[reference.workflowId + "@" + reference.revision];
      if (!target) return { step, node: undefined };
      graph = target;
    }
    return { step, node: graph.nodes.find(item => item.id === step.nodeId) };
  });
  const toolNodes = stepRecords.filter(({ node }) => node?.type === "core.tool" || node?.type === "core.tool_dispatch");
  const toolFailures = toolNodes.filter(({ step }) => !success(step)).length;
  const returnedTools = toolNodes.filter(({ step }) => success(step)).reduce((count, { step, node }) => {
    const value = step.output;
    const messages = value && typeof value === "object" && !Array.isArray(value) ? value.toolMessages : undefined;
    return count + (node?.type === "core.tool_dispatch" ? (Array.isArray(messages) ? messages.length : 0) : 1);
  }, 0);
  // New traces count both start and finish events. Legacy runs have one event per step.
  const transitions = browserStepEvents(steps, run.createdAt, 0);
  const traceComplete = transitions.length === run.lastSeq && steps.length > 0
    && transitions.every((event, i) => event.seq === i + 1)
    && (!failed || failedSteps.length > 0) && (completed || failed);
  const dimension = (
    key: string, label: string, status: WorkflowEvaluationDimension["status"], reason: string,
    evidence: WorkflowEvaluationDimension["evidence"],
  ): WorkflowEvaluationDimension => ({ key, label, status, source: "rule", reason, evidence });
  const statuses: Record<string, string> = { success: "已完成", failed: "执行失败", cancelled: "已取消", continued: "已移交" };
  const statusText = statuses[run.status] ?? run.status;
  const toolEvidence = toolNodes.slice(0, 30).map(({ step, node }) => ({
    label: safeLabel(node?.label ?? step.nodeId),
    value: success(step) ? "步骤已完成" : step.error?.httpStatus ? "请求失败 · HTTP " + step.error.httpStatus : "工具步骤未完成",
  }));
  const dimensions = [
    dimension("execution", "运行状态", completed ? "passed" : failed ? "failed" : "not_evaluated", statusText,
      [{ label: "本机运行记录", value: statusText }, ...(run.error ? [{ label: "错误代码", value: run.error.code }] : [])]),
    dimension("output", "输出结构", !schema ? "not_evaluated" : schema.valid ? "passed" : "failed",
      !schema ? "本机记录缺少可验证的最终输出。" : schema.valid ? "实际输出符合此版本的输出结构。" : "实际输出不符合此版本的输出结构。",
      schema?.issues.slice(0, 12).map(issue => ({ label: "结构规则", value: issue.keyword })) ?? []),
    dimension("steps", "执行步骤", failedSteps.length ? "failed" : traceComplete ? "passed" : "not_evaluated",
      failedSteps.length ? "运行记录中有未完成的步骤。" : traceComplete ? "已记录的实际执行步骤均已完成。" : "可核对的执行轨迹不足。",
      stepRecords.slice(0, 30).map(({ step, node }) => ({ label: safeLabel(node?.label ?? step.nodeId), value: success(step) ? "已完成" : "未完成" }))),
    dimension("tools", "工具调用", toolFailures ? "failed" : returnedTools ? "passed" : traceComplete ? "not_applicable" : "not_evaluated",
      toolFailures ? "有工具步骤执行失败。" : returnedTools ? "已找到工具实际返回的记录。" : toolNodes.length ? "历史记录中没有工具结果。" : "本次运行未调用工具。",
      toolEvidence),
  ];
  const hardFailures = dimensions.filter(item => item.status === "failed").map(item => ({
    code: item.key, reason: item.reason, evidence: item.evidence.map(evidence => evidence.value).join("、") || item.reason,
  }));
  const outcome = hardFailures.length ? "failed" : completed && traceComplete && schema?.valid ? "rules_passed" : "insufficient_evidence";
  const configured = Boolean(evaluationConfig?.enabled && evaluationConfig.goal && evaluationConfig.criteria.length && evaluationConfig.providerRef && evaluationConfig.modelRef);
  const semantic: WorkflowEvaluationReport["semantic"] = hardFailures.length
    ? { status: "skipped_hard_failure", reason: "请先处理未通过的运行检查。" }
    : outcome === "insufficient_evidence" ? { status: "insufficient_evidence", reason: "本机记录缺少可核对的运行证据。" }
      : configured ? { status: "not_evaluated", reason: "已保存本次运行的目标和标准。可手动调用所选模型逐项评价。" }
        : { status: "not_configured", reason: "可在工作流的「完成评价设置」中填写目标、标准并选择模型。" };
  const generatedAt = run.finishedAt ?? run.createdAt;
  const report: WorkflowEvaluationReport = {
    schemaVersion: 1, promptVersion, generatedAt, mode: "rules", outcome,
    headline: outcome === "failed" ? "运行检查发现问题" : outcome === "rules_passed" ? "基础运行检查通过" : "运行证据不足",
    summary: "根据本机保存的实际运行状态、输出结构、步骤和工具记录生成。",
    dimensions, hardFailures, suggestions: [], semantic,
    trace: { complete: traceComplete, expectedNodeCount: definition.nodes.length, stepCount: steps.length, failedStepCount: failedSteps.length,
      toolEventCount: returnedTools + toolFailures, toolFailureCount: toolFailures, toolCallCount: returnedTools + toolFailures },
    rubric: { version: evaluationConfig?.version ?? 0, goal: evaluationConfig?.goal ?? "", criteria: evaluationConfig?.criteria ?? [] },
    limitations: ["基础检查核对实际执行与数据结构。回答是否满足目标，需要结合评分标准评价。"],
  };
  return {
    evaluationId: run.runId + ":rules", runId: run.runId, workflowId: run.workflowId, revision: run.revision, trigger: "automatic",
    status: "completed", outcome, mode: "rules", semanticStatus: semantic.status, rubricVersion: report.rubric.version,
    providerRef: configured ? evaluationConfig?.providerRef ?? null : null, modelRef: configured ? evaluationConfig?.modelRef ?? null : null,
    report, error: null, attemptCount: 1, maxAttempts: 1, supersedesId: null, createdAt: generatedAt, startedAt: generatedAt, finishedAt: generatedAt,
  };
}

export function browserSemanticReport(
  report: WorkflowEvaluationReport, text: string, model: string, secrets: readonly string[],
): WorkflowEvaluationReport {
  const parsed = JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/, "")) as JsonValue;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Array.isArray(parsed.criteria)
    || parsed.criteria.length !== report.rubric.criteria.length || containsBrowserRunSecret(parsed, secrets)) {
    throw new Error("评价模型未返回可用的逐项结果。");
  }
  const dimensions = parsed.criteria.map((item, index): WorkflowEvaluationDimension => {
    if (!item || typeof item !== "object" || Array.isArray(item) || typeof item.passed !== "boolean"
      || typeof item.reason !== "string" || !item.reason.trim() || item.reason.length > 500) throw new Error("评价模型未返回可用的逐项结果。");
    return { key: "criterion-" + (index + 1), label: report.rubric.criteria[index], source: "semantic",
      status: item.passed ? "passed" : "failed", reason: item.reason, evidence: [] };
  });
  const passed = dimensions.every(item => item.status === "passed");
  return {
    ...report, generatedAt: new Date().toISOString(), mode: "semantic", outcome: passed ? "passed" : "needs_improvement",
    headline: passed ? "目标评价通过" : "部分评分标准需要改进",
    summary: "评价模型根据本机运行的可用输出和冻结的评分标准逐项检查。",
    dimensions: [...report.dimensions, ...dimensions],
    semantic: { status: "completed", reason: "已使用所选模型逐项核对。", model },
  };
}
