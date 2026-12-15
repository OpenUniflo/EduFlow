import { describe, expect, it } from "vitest";
import type { PersonalLearningGoal } from "../../src/shared/learning/personalLearning.js";
import { rankPersonalLearning, type Ranker } from "./personalLearningPolicy.js";

const goal: PersonalLearningGoal = { courseId: "course", title: "Goal", criteria: ["a", "b"].map(id => ({
  criterionId: id, version: 1, title: id, nodeId: id, evidence: [], blocked: false,
  activities: (["example","guided"] as const).map(purpose => ({ pathId: id + purpose, title: purpose, revision: 1, purpose })),
})) };
const last: Ranker = { version: "alternative", select: async candidates => candidates[candidates.length - 1].id };

describe("independent personal learning policies", () => {
  for (const node of [undefined,last]) for (const activity of [undefined,last]) {
    it(`applies node ${node?.version} and activity ${activity?.version}`, async () => {
      const plan = await rankPersonalLearning(goal, { node, activity });
      const id = node ? "b" : "a";
      expect(plan.current?.criterionId).toBe(id);
      expect(plan.current?.recommended?.pathId).toBe(id + (activity ? "guided" : "example"));
      expect(plan.strategies.activity.candidates).toEqual([id + "example",id + "guided"]);
    });
  }
  for (const failedLayer of ["node","activity"] as const) {
    for (const reason of ["invalid_candidate","unavailable","timeout"]) {
      it(`falls back for ${failedLayer} on ${reason}`, async () => {
        const faulty: Ranker = { version: "faulty", select: async () => {
          if (reason === "unavailable") throw new Error("offline");
          if (reason === "timeout") return new Promise<string>(() => {});
          return "ineligible";
        } };
        const plan = await rankPersonalLearning(goal, { node: last, activity: last, [failedLayer]: faulty }, 10);
        expect(plan.strategies[failedLayer].fallback).toBe(reason);
        expect(plan.strategies[failedLayer === "node" ? "activity" : "node"].effective).toBe(last.version);
        expect(plan.current?.recommended?.pathId).toBe(failedLayer === "node" ? "aguided" : "bexample");
      });
    }
  }
  it("records shadow choice without changing the served recommendation", async () => {
    const plan = await rankPersonalLearning(goal, { node: { ...last, shadow: true } });
    expect(plan.strategies.node.shadow).toBe("b");
    expect(plan.current?.criterionId).toBe("a");
  });
});
