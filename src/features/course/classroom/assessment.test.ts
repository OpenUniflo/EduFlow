import { it, expect } from "vitest";
import {
  aggregate,
  calculate,
  checkMarks,
  defaultRubric,
  executionShape,
  modelScope,
  publicTask,
  ruleMarks,
  rubricError,
  stableJson,
  type Report,
} from "./assessment";
import type { PracticeTask } from "./model";
import type { WorkflowDefinitionV2 } from "@/features/workflow/domain/v2/types";
const ex = { id: "ex", name: "A", input: { a: 1 }, expected: { x: 1, y: "yes" } };
const r = defaultRubric();
const base = r.criteria[0];
r.criteria = [
  { ...base, method: "keyword", field: "y", max: 8 },
  { ...base, id: "2", method: "exact", field: "x", max: 2, min: 2 },
];
const marks = ruleMarks(r, ex, { x: 2, y: "yes." });
const low = { status: "complete", marks } as Report;
const high = { status: "complete", marks: ruleMarks(r, ex, ex.expected) } as Report;
it("normalizes points but enforces raw minimum", () => {
  expect(calculate(r, marks)).toEqual({ score: 80, minimum: false, passed: false });
  expect(rubricError(r, [{ ...ex, expected: {} }])).toContain("预期值");
  expect(publicTask({ rubric: r, cases: [ex] } as unknown as PracticeTask).cases[0]).not.toHaveProperty(
    "expected"
  );
});
it("handles rounding up, pending and average rules", () => {
  expect(aggregate({ ...r, mode: "ratio", ratio: 50 }, [high, low, low], 3).passed).toBe(false);
  expect(aggregate({ ...r, mode: "ratio", ratio: 50 }, [high, high, low], 3).passed).toBe(true);
  expect(aggregate({ ...r, mode: "average" }, [high, low], 2).passed).toBe(false);
  expect(aggregate(r, [high, { ...low, status: "pending" }], 2).passed).toBeNull();
});
it("checks evidence and rejects incomplete or excessive marks", () => {
  const m = { ...marks[0], score: 100, quote: "ok" };
  expect(checkMarks([base], [m], "ok")).toBe(true);
  expect(checkMarks([base], [m], "other")).toBe(false);
  expect(checkMarks([base], [{ ...m, score: 101 }], "ok")).toBe(false);
  expect(checkMarks([base], [], "ok")).toBe(false);
});
it("scopes a model evaluation to the requested field, without answers or unrelated requirements", () => {
  const task = {
    rubric: { ...r, criteria: [...r.criteria, { ...base, id: "3", field: "y", method: "ai" }] },
    cases: [ex],
    expectedOutput: "global requirements",
  } as unknown as PracticeTask;
  const data = modelScope(task, { x: 2, y: "text", other: "unrelated" });
  expect(data.output).toEqual({ y: "text" });
  expect(data.requirements).toBeUndefined();
  expect(data.separatelyGraded).toHaveLength(2);
  expect(JSON.stringify(data)).not.toContain("yes");
  expect(data.criteria.map((c) => c.id)).toEqual(["3"]);
});
it("compares execution only", () => {
  const shape = (revision: number, n: number) =>
    stableJson(
      executionShape({ revision, nodes: [{ config: { n } }] } as unknown as WorkflowDefinitionV2, [])
    );
  expect(shape(1, 1)).toBe(shape(2, 1));
  expect(shape(2, 2)).not.toBe(shape(2, 1));
});
