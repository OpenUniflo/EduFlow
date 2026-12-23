import { describe, expect, it } from "vitest";
import { routeOnlyRuntime as runtime } from "../runtime/courseFoundation.fixture";
import { planPointMigration, reconcilePointMappings } from "./migration";

const platform = { kind: "platform" as const, runtime };
const coverage = runtime.curriculumCoverages[0];
const base = { title: "Sample", description: "", type: "concept", criteria: [] };
const original = { ...base, activities: ["activity"], requirements: [30] };
const proof = {
  positionKey: planPointMigration(platform).positions[0].key,
  nodeId: coverage.nodeId, revisionId: "original", original, retained: original,
  source: { nodeId: coverage.nodeId, revisionId: "original", base },
};

describe("P1 learning point dry run", () => {
  it("A46 preserves verified additions, separates changed content and quarantines missing evidence", () => {
    expect(planPointMigration(platform).positions[0].action).toBe("review");
    expect(planPointMigration(platform, [proof])).toMatchObject({ unresolved: 0, positions: [{ action: "reference" }] });
    const changed = { ...proof, retained: { ...original, requirements: [1] } };
    expect(planPointMigration(platform, [changed]).positions[0]).toMatchObject({
      action: "review", reason: "unverified-copy", recommendation: "copy", targetRevisionId: null,
    });
    expect(planPointMigration(platform, [proof, changed]).positions[0].action).toBe("review");
    expect(planPointMigration(platform, [{ ...proof, nodeId: "another" }]).unresolved).toBe(1);
    expect(planPointMigration(platform, [{ ...proof, retained: null }]).unresolved).toBe(1);
  });

  it("A71 requires independent copy lineage, exact metadata and the same ledger target", () => {
    const copy = { nodeId: "new", revisionId: "target", sourceRevisionId: "original", base };
    const edited = { ...proof, retained: { ...original, activities: [] }, copy, copyRevisionId: "target" };
    const plan = planPointMigration(platform, [edited]);
    expect(plan).toMatchObject({ unresolved: 0, positions: [{ action: "copy", targetRevisionId: "target" }] });
    for (const patch of [{ nodeId: proof.nodeId }, { revisionId: "different" }, { sourceRevisionId: null },
        { base: { ...base, description: "different" } }]) {
      expect(planPointMigration(platform, [{ ...edited, copy: { ...copy, ...patch } }]).positions[0])
        .toMatchObject({ action: "review", reason: "unverified-copy" });
    }
    const key = proof.positionKey;
    const sourceDigest = "a".repeat(64);
    const record = { sourceEnvironment: "local", positionKey: key, ruleVersion: "1.6",
      sourceDigest, decision: "copy" as const, targetRevisionId: "target" };
    const digests = new Map([[key, sourceDigest]]);
    expect(reconcilePointMappings("local", plan, digests, [record])).toMatchObject({ skip: [key], ready: true });
    expect(reconcilePointMappings("local", plan, digests, [{...record, targetRevisionId: "other"}]))
      .toMatchObject({ conflicts: [key], ready: false });
    const forged = { ...original, criteria: ["forged"] };
    expect(planPointMigration(platform, [{ ...proof, original: forged, retained: forged }]).positions[0])
      .toMatchObject({ action: "review", reason: "unverified-source" });
  });

  it("never applies another course revision's evidence", () => {
    const next = { ...platform, runtime: { ...runtime, revision: "updated" } };
    expect(planPointMigration(next, [proof])).toMatchObject({ unresolved: 2, unusedProofs: [proof.positionKey] });
  });

  it("keeps one task for multiple ordered positions, retaining unplaced and broken tasks", () => {
    const source = { ...platform, runtime: {
      ...runtime,
      curriculumCoverages: [{ ...coverage, id: "second", order: 1 }, coverage],
      assignments: ["shared", "unplaced", "broken"].map((id, order) => ({
        id, order, title: id, courseId: runtime.course.id, mode: "instruction" as const,
        requirements: [], acceptanceCriteria: [], description: "", expectedOutput: "",
      })),
      assignmentCoverages: ["shared", "broken", "missing"].map(assignmentId => ({
        id: assignmentId, assignmentId, role: "practice" as const,
        nodeId: assignmentId === "broken" ? "unknown" : coverage.nodeId,
      })),
    }};
    const report = planPointMigration(source);
    expect(report.assignments.map(row => row.reason)).toEqual(["ambiguous", "unplaced", "invalid-coverage"]);
    expect(report.assignments[0].candidates).toEqual(report.positions.map(row => row.key));
    expect(report.positions[0].key).toBe(proof.positionKey);
    expect(report.orphanLinks).toEqual(["missing"]);
    expect(planPointMigration(source)).toEqual(report);
  });

  it("does not grant access from a class map or drop a release missing from that map", () => {
    const node = { id: coverage.nodeId, title: "", content: "", tasks: [{ id: "hidden", title: "" }], materials: [] };
    const source = { kind: "class" as const, classId: "a", courseId: runtime.course.id, revision: 1,
      releasedTaskIds: ["issued"], map: { title: "", chapters: [{ id: "chapter", title: "", nodes: [node, node] }] } };
    const report = planPointMigration(source);
    expect(report.conflicts).toHaveLength(1);
    expect(report.assignments[0].reason).toBe("not-issued");
    expect(report.missingFromMap).toEqual(["issued"]);
    expect(report.positions[0].key).not.toBe(planPointMigration({ ...source, classId: "b" }).positions[0].key);
  });
});

describe("migration ledger reconciliation", () => {
  const plan = planPointMigration(platform, [proof]);
  const key = proof.positionKey;
  const digests = new Map([[key, "a".repeat(64)]]);
  const record = { sourceEnvironment: "isolated", positionKey: key, ruleVersion: "1.6",
    sourceDigest: "a".repeat(64), decision: "reference" as const, targetRevisionId: proof.revisionId };
  it("isolates environments and skips exactly verified replays", () => {
    expect(reconcilePointMappings("other", plan, digests, [record])).toMatchObject({ insert: [key], ready: true });
    expect(reconcilePointMappings("isolated", plan, digests, [record])).toMatchObject({ skip: [key], insert: [], ready: true });
  });
  it("blocks duplicate rows, changed sources and missing evidence", () => {
    for (const rows of [[record, record], [{ ...record, targetRevisionId: "other" }], [{ ...record, ruleVersion: "1" }]]) {
      expect(reconcilePointMappings("isolated", plan, digests, rows)).toMatchObject({ ready: false, conflicts: [key] });
    }
    expect(reconcilePointMappings("isolated", plan, new Map(), [])).toMatchObject({ ready: false, review: [key] });
    expect(reconcilePointMappings("isolated", { ...plan, positions: [] }, digests, [record]))
      .toMatchObject({ ready: false, missing: [key] });
  });
});

it("keeps explicitly placed practices without introducing assessment coverage",()=>{
  const task={id:"practice",title:"Practice",required:true,practiceOnly:true};
  const point={id:"p",title:"Point",content:"",materials:[],tasks:[task]};
  const plan=planPointMigration({kind:"class",classId:"room",courseId:"course",revision:1,releasedTaskIds:["practice"],
    map:{title:"Sample",chapters:[{id:"ch",title:"Chapter",nodes:[point]}]}});
  expect(plan.assignments[0]).toMatchObject({reason:null,candidates:[plan.positions[0].key]});
});
