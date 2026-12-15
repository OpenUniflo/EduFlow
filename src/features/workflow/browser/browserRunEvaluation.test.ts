import { describe, expect, it } from "vitest";
import { createNodeV2, createWorkflowV2 } from "../domain/v2/factory";
import type { WorkflowEvaluationConfig, WorkflowRunV2, WorkflowStepV2 } from "../domain/v2/types";
import { browserRunEvaluation, browserSemanticReport } from "./browserRunEvaluation";

const definition = createWorkflowV2();
definition.outputSchema = { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] };
definition.nodes.push(createNodeV2("core.llm", "model"), createNodeV2("core.tool_dispatch", "tool"));

const ended = "2026-12-07T10:00:00Z";
const run: WorkflowRunV2 = {
  runId: "run", workflowId: "workflow", revision: 1, status: "success", mode: "live", verification: "unverified",
  definitionHash: "", semanticHash: "", compileFingerprint: "", environmentRef: "browser", environmentRevision: "1", policyVersion: "test",
  lastSeq: 2, output: { answer: "A verified result" }, createdAt: ended, finishedAt: ended,
};
const steps: WorkflowStepV2[] = [
  { stepId: "one", runId: run.runId, nodeId: "model", invocation: 1, attempt: 1, status: "success", output: { toolCalls: [{ id: "planned" }, { id: "actual" }] } },
  { stepId: "two", runId: run.runId, nodeId: "tool", invocation: 2, attempt: 1, status: "success", output: { toolMessages: [{ toolCallId: "actual" }] } },
];
const evaluationConfig: WorkflowEvaluationConfig = {
  workflowId: "workflow", version: 2, enabled: true, goal: "查询实际结果", criteria: ["回答有依据"],
  providerRef: "test", modelRef: "test-model", environmentRef: "browser", updatedAt: ended,
};

describe("browser run reports", () => {
  it("counts start and finish transitions and detects missing events", () => {
    const current = steps.map((s,i)=>({...s,startSeq:i*2+1,finishSeq:i*2+2}));
    const options = {run:{...run,lastSeq:4}, steps:current, snapshot:{definition}};
    expect(browserRunEvaluation(options)?.outcome).toBe("rules_passed");
    current[1].startSeq = 2;
    expect(browserRunEvaluation(options)?.outcome).toBe("insufficient_evidence");
  });
  it("counts actual tool results and retains the frozen rubric for opt-in evaluation", () => {
    const evaluation = browserRunEvaluation({ run, steps, snapshot: { definition }, evaluationConfig })!;
    expect(evaluation).toMatchObject({ outcome: "rules_passed", semanticStatus: "not_evaluated", rubricVersion: 2 });
    expect(evaluation.report?.trace).toMatchObject({ complete: true, toolCallCount: 1 });
    const refined = browserSemanticReport(evaluation.report!, '{"criteria":[{"passed":false,"reason":"未说明依据"}]}', "test-model", []);
    expect(refined.outcome).toBe("needs_improvement");
    expect(refined.dimensions.find(item => item.source === "semantic")).toMatchObject({ label: "回答有依据", source: "semantic", status: "failed" });
    expect(() => browserSemanticReport(evaluation.report!, '{"criteria":[{"passed":true,"reason":"private-text"}]}', "test-model", ["private-text"])).toThrow();
  });

  it("keeps a tool failure and invalid output in the factual report", () => {
    const failure = browserRunEvaluation({ run: { ...run, status: "failed" }, snapshot: { definition },
      steps: [steps[0], { ...steps[1], status: "failed", error: { code: "DENIED", message: "Private response", httpStatus: 403 } }] })!;
    expect(failure).toMatchObject({ outcome: "failed", semanticStatus: "skipped_hard_failure" });
    expect(failure.report?.dimensions.find(item => item.key === "tools")).toMatchObject({ status: "failed", evidence: [{ value: "请求失败 · HTTP 403" }] });
    expect(JSON.stringify(failure)).not.toContain("Private response");

    const invalid = browserRunEvaluation({ run: { ...run, output: {} }, snapshot: { definition }, steps })!;
    expect(invalid.outcome).toBe("failed");
    expect(invalid.report?.dimensions.find(item => item.key === "output")).toMatchObject({ status: "failed" });
  });
});
