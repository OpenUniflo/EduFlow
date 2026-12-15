import { expect, it } from "vitest";
import { reviewOnlyTargets } from "./classCourseGraph";
import type { KnowledgeGraph } from "../../src/features/knowledge/types";

it("allows only the class-authored activity without required paths or unmet hard dependencies", () => {
  const graph = { nodes: [{id:"topic",scope:"user",status:"active"},{id:"other",scope:"global",status:"active"}],
    edges: [{source:"other",target:"topic",strength:"hard"}] } as unknown as KnowledgeGraph;
  const ready = (id:string, learned:string[], required:string[]) =>
    reviewOnlyTargets([id],graph,new Set(learned),new Set(required));
  expect(ready("topic",[],[])).toBe(false);
  expect(ready("topic",["other"],["topic"])).toBe(false);
  expect(ready("topic",["other"],[])).toBe(true);
  expect(ready("other",[],[])).toBe(false);
  expect(ready("missing",[],[])).toBe(false);
});
