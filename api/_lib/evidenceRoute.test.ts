import { describe, expect, it } from "vitest";
import type { PersonalLearningStep } from "../../src/shared/learning/personalLearning.js";
import { projectEvidenceRoute } from "./evidenceRoute.js";

function standard(nodeId: string, criterionId: string, passed: boolean): PersonalLearningStep {
  const proof = { kind: "work" as const, id: "evidence-" + criterionId, at: "2024-01-01", passed, explanation: "" };
  return { nodeId, criterionId, version: 1, title: criterionId, activities: [], evidence: [proof], blocked: false, proof: passed ? proof : undefined };
}

describe("course evidence route", () => {
  it("removes only fully evidenced leaves, keeps explicit includes and returns leaves whose proof lapsed", () => {
    const goal = { courseId: "course", title: "goal", reason: "", steps: [
      standard("leaf", "a", true), standard("mixed", "b", true), standard("mixed", "c", false),
      standard("upstream", "d", true), standard("included", "e", true), standard("reopened", "f", false),
    ], studyRoute: [{nodeId:"mixed", criterionId:"c", version:1, activityId:"lesson"}] };
    const active = { constraints: { includeNodeIds: ["included"], excludeNodeIds: ["manual", "reopened"] },
      snapshot: { selectedNodeIds:["leaf","upstream","mixed","included"], studyPlan: { excludedNodes: ["reopened"], proved: [], remaining: [] } } };
    const result = projectEvidenceRoute(goal, active, {prerequisiteEdges: [{id:"dependency", source:"upstream", target:"mixed", strength:"hard"}, {id:"outside",source:"leaf",target:"outside-course",strength:"hard"}]});
    expect(result.constraints).toEqual({includeNodeIds:["included"], excludeNodeIds:["leaf","manual"]});
    expect(result.studyPlan.proved.map(p=>p.id)).toEqual(["a","b","d","e"]);
    expect(result.studyPlan.remaining).toEqual(goal.studyRoute);
  });
});
