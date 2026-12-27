import { it, expect } from "vitest";
import { reviewDecision } from "@/shared/learning/reviewDecision";
import { createEditorV2, createWorkflowV2 } from "@/features/workflow/domain/v2/factory";
import type { WorkflowDefinitionV2 } from "@/features/workflow/domain/v2/types";
import { portablePackage } from "@/features/workflow/domain/v2/workflowPackage";
import { checkSelectedSubmission, selectedReceipt, selectedSubmission } from "../practice/resultDelivery";
import { caseDeclarations, readWorkArtifact } from "./workArtifact";
import { executionShape, markSchema, publicTask, rubricSchema, stableJson, type Rubric } from "./assessment";
import { practiceSettings } from "./practiceSettings";
import type { PracticeSettings, PracticeTask } from "./model";

const ex = { id: "ex", name: "A", input: { a: 1 }, expected: { x: 1, y: "yes" } };
const base = { id: "1", name: "输出质量", description: "结合题目要求，检查最终输出是否准确、完整。" };
const r: Rubric = {
  version: 1, source: "preset", auto: true, mode: "all", cutoff: 80, ratio: 50,
  criteria: [
    { ...base, method: "keyword", field: "y", max: 8, min: 0 },
    { ...base, id: "2", method: "exact", field: "x", max: 2, min: 2 },
  ],
};
const criteria = r.criteria.map(c => ({ rubric: c.description }));
const low = { x: 2, y: "yes." };
const high = ex.expected;

it("keeps legacy criteria without scores and requires each item to pass", () => {
  const legacy = { rubric: r, cases: [ex], minimumRuns: 1 };
  const resolved = practiceSettings({ mode: "workflow", workflowTemplateId: "template", classPractice: legacy });
  expect(resolved).toEqual({ valid: true, settings: {
    cases: [ex], minimumRuns: 1, guidance: { source: "preset", criteria: [base, { ...base, id: "2" }] }
  } });
  const rejected = [
    { ...criteria[0], index: 0, passed: true, evidence: low.y },
    { ...criteria[1], index: 1, passed: false, evidence: String(low.x) },
  ];
  expect(reviewDecision(criteria, rejected)?.status).toBe("needs_revision");
  expect(reviewDecision(criteria, [{ ...rejected[0], score: 80 }, rejected[1]])).toBeUndefined();
  for (const expected of [ex.expected, {}]) {
    const visible = publicTask({ ...legacy, cases: [{ ...ex, expected }] });
    expect(visible.cases[0]).not.toHaveProperty("expected");
    expect(visible).not.toHaveProperty("rubric");
  }
});

it("requires complete item decisions regardless of legacy ratios or averages", () => {
  // Verdicts belong to the reviewer. Legacy score thresholds cannot substitute for a missing decision.
  for (const mode of ["ratio", "average", "all"] as const) {
    const visible: PracticeSettings = publicTask({ rubric: { ...r, mode }, cases: [ex], minimumRuns: 1 });
    expect(visible).not.toHaveProperty("rubric");
    expect(visible.guidance?.criteria).toEqual([base, { ...base, id: "2" }]);
  }
  const yes = { passed: true, evidence: JSON.stringify(high) };
  const no = { passed: false, evidence: JSON.stringify(low) };
  const original = ["A", "B", "C"].map(rubric => ({ rubric }));
  const judged = (items: (typeof yes)[]) => items.map((item, index) => ({ ...original[index], index, ...item }));
  expect(reviewDecision(original, judged([yes, no, no]))?.status).toBe("needs_revision");
  expect(reviewDecision(original, judged([yes, yes, no]))?.status).toBe("needs_revision");
  expect(reviewDecision(original, judged([yes, yes, yes]))?.status).toBe("accepted");
  expect(reviewDecision(original.slice(0, 2), judged([yes, no]))?.status).toBe("needs_revision");
  expect(reviewDecision(original.slice(0, 2), judged([yes]))).toBeUndefined();
  expect(reviewDecision(original.slice(0, 2), [judged([yes])[0], { ...no, status: "pending" }])).toBeUndefined();
});

it("requires evidence and rejects missing or scored judgments", () => {
  const mark = { id: base.id, score: 100, quote: "ok", reason: "符合案例要求。", suggestion: "" };
  expect(markSchema.parse(mark)).toEqual(mark);
  expect(markSchema.safeParse({ ...mark, score: 101 }).success).toBe(false);
  const item = { index: 0, ...criteria[0], evidence: mark.quote, passed: true };
  const original = criteria.slice(0, 1);
  expect(reviewDecision(original, [item])?.status).toBe("accepted");
  expect(reviewDecision(original, [{ ...item, evidence: " " }])).toBeUndefined();
  expect(reviewDecision(original, [{ ...item, score: mark.score }])).toBeUndefined();
  expect(reviewDecision(original, [])).toBeUndefined();
});

it("limits selected results to declared fields without answers or unrelated requirements", async () => {
  const rubric = rubricSchema.parse({ ...r, criteria: [...r.criteria, {
    ...base, id: "3", field: "y", method: "ai", max: 100, min: 0,
  }] });
  const task: PracticeTask = {
    id: "task", courseId: "course", workflowTemplateId: "template", mode: "workflow",
    title: "Task", courseTitle: "Course", description: "", materials: [], knowledge: [], prerequisites: [],
    acceptanceCriteria: ["Answer"], requirements: [], expectedOutput: "global requirements",
    rubric, cases: [ex], submissionMode: "results", minimumRuns: 1,
    resultFields: [{ caseId: ex.id, field: "y", type: "string", required: true }],
    outputSchema: { type: "object", properties: { x: { type: "integer" }, y: { type: "string" }, other: { type: "string" } } },
  };
  const visible = publicTask(task);
  expect(visible.guidance?.criteria).toEqual([base, { ...base, id: "2" }, { ...base, id: "3" }]);
  const definition = { ...createWorkflowV2(), workflowId: "work", revision: 1,
    inputSchema: { type: "object", properties: { a: { type: "integer" } } }, outputSchema: task.outputSchema! };
  const document = { definition, editor: createEditorV2(definition), resourceHints: [] };
  const pack = portablePackage({ format: "eduflow.workflow", version: 2, root: document, children: [] }, "pinned");
  const work = { version: 1, workflowId: "work", revision: 1, pack };
  const output = { x: 2, y: "text", other: "unrelated" };
  const run = { caseId: ex.id, runId: crypto.randomUUID(), startedAt: "", finishedAt: "",
    document, input: ex.input, output, steps: [], references: [] };
  const context = { owner: "learner", task: visible, deliveryId: "delivery", releaseId: "release", inputs: {} };
  const caseResults = caseDeclarations(visible, work, [run], {}, context.releaseId);
  const frozen = readWorkArtifact({ ...work, caseResults }, visible);
  const sent = await selectedSubmission(frozen, context);
  const receipt = selectedReceipt(await checkSelectedSubmission(sent, task, context));
  expect(receipt.caseResults.map(row => row.output)).toEqual([{ y: "text" }]);
  expect(receipt).not.toHaveProperty("pack");
  expect(JSON.stringify(receipt)).not.toMatch(/global requirements|expected|unrelated|yes|criteria|selfReview/);
  await expect(checkSelectedSubmission({
    ...sent, caseResults: [{ ...sent.caseResults[0], output }],
  }, task, context)).rejects.toThrow(/结果字段/);
  const bytes = (content: unknown) => new TextEncoder().encode(JSON.stringify(content)).byteLength;
  const value = frozen.caseResults![0].output!;
  value.y = "blob:https://example.test/abc";
  const privateValue = /请移除附件、文件地址、原始文件内容或凭据/;
  await expect(selectedSubmission(frozen, context)).rejects.toThrow(privateValue);
  await expect(checkSelectedSubmission({
    ...sent, caseResults: [{ ...sent.caseResults[0], output: value }],
  }, task, context)).rejects.toThrow(privateValue);
  value.y = ".".repeat(512 * 1024 - bytes(sent) + output.y.length);
  const full = await selectedSubmission(frozen, context);
  expect(bytes(await checkSelectedSubmission(full, task, context))).toBe(512 * 1024);
  value.y += ".";
  await expect(selectedSubmission(frozen, context)).rejects.toThrow(/过大/);
  await expect(checkSelectedSubmission({
    ...full, caseResults: [{ ...full.caseResults[0], output: value }],
  }, task, context)).rejects.toThrow(/过大/);
});

it("compares execution only", () => {
  const shape = (revision: number, n: number) =>
    stableJson(
      executionShape({ revision, nodes: [{ config: { n } }] } as unknown as WorkflowDefinitionV2, [])
    );
  expect(shape(1, 1)).toBe(shape(2, 1));
  expect(shape(2, 2)).not.toBe(shape(2, 1));
});
