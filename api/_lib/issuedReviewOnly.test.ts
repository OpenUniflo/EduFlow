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

it("requires the course prerequisite even if the shared target was learned elsewhere",async()=>{
  const {issuedPointReady}=await import("./classCourseGraph");
  const graph={nodes:[{id:"before",scope:"user",status:"active"},{id:"target",scope:"global",status:"active"}],
    edges:[],revisions:[]} as unknown as KnowledgeGraph;
  const map={title:"Course",chapters:[],relations:[{id:"edge",source:"before",target:"target",strength:"hard" as const}]};
  const ready=(base:string[],completed:string[],ids=["target"])=>issuedPointReady(ids,graph,map,
    new Set(base),new Set(completed),new Set());
  expect(ready(["target"],[])).toBe(false);
  expect(ready([],["before"])).toBe(false);
  expect(ready(["target"],["before"])).toBe(true);
  expect(ready([],[],["before"])).toBe(true);
  expect(ready(["missing"],["before"],["missing"])).toBe(false);
  graph.nodes[0].status="deprecated";
  expect(ready(["target"],["before"])).toBe(false);
});
