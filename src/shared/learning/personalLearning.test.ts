
import { describe, expect, it } from "vitest";
import { planPersonalLearning, type PersonalLearningCriterion, type PersonalLearningEvidence } from "./personalLearning";

const observation = (kind: PersonalLearningEvidence["kind"], passed: boolean, day: number): PersonalLearningEvidence => ({
  kind, passed, at: `2026-11-${day}T00:00:00Z`, id: `${kind}-${day}`, explanation: passed ? "证明已核验" : "仍需补证",
});
const goal = (first: PersonalLearningEvidence[], second: PersonalLearningEvidence[], blocked = false) => ({
  courseId: "course", assignmentId: "goal", title: "Practice",
  criteria: [
    { criterionId: "a", nodeId: "node-a", evidence: first },
    { criterionId: "b", nodeId: "node-b", evidence: second },
  ].map((criterion): PersonalLearningCriterion => ({
    ...criterion, title: criterion.criterionId, version: 1, blocked: blocked && criterion.criterionId === "a",
    activities: [
      { pathId: "example-" + criterion.criterionId, revision: 1, title: "案例", purpose: "example" },
      { pathId: "guided-" + criterion.criterionId, revision: 1, title: "引导", purpose: "guided" },
      { pathId: "check-" + criterion.criterionId, revision: 1, title: "检查", purpose: "check" },
    ],
  })),
});

describe("personal learning goal", () => {
  it("uses observed practice difficulty to change method without granting independent proof", () => {
    const original=goal([],[]);
    const plain=planPersonalLearning(original);
    const updated=planPersonalLearning({...original,criteria:original.criteria.map(c=>({...c,practiceNeedsSupport:true}))});
    expect(updated.current?.criterionId).toBe(plain.current?.criterionId);
    expect(plain.current?.recommended?.purpose).toBe("example");
    expect(updated.current?.recommended?.purpose).toBe("guided");
    expect(updated.current?.proof).toBeUndefined();
  });
  it("waives proved rubric rows and changes the remaining route for the same goal", () => {
    const work = observation("work", true, 21);
    const a = planPersonalLearning(goal([work], []));
    const b = planPersonalLearning(goal([], [work]));
    expect(a.steps.map((step) => step.criterionId)).toEqual(["a", "b"]);
    expect(b.steps.map((step) => step.criterionId)).toEqual(["b", "a"]);
    expect(a.current?.criterionId).toBe("b");
    expect(b.current?.criterionId).toBe("a");
    expect(a.reason).toContain("作品评价");
  });

  it("recommends different activities for the same criterion and updates after a check", () => {
    const failed = planPersonalLearning(goal([observation("check", false, 22)], []));
    const cold = planPersonalLearning(goal([], []));
    expect(failed.current?.criterionId).toBe(cold.current?.criterionId);
    expect(failed.current?.recommended?.purpose).toBe("guided");
    expect(cold.current?.recommended?.purpose).toBe("example");
    const passed = planPersonalLearning(goal([observation("check", true, 23)], []));
    expect(passed.current?.criterionId).toBe("b");
    expect(passed.reason).toContain("独立检查");
  });

  it("keeps proved evidence separate from newer errors and respects blocked activities", () => {
    const work = observation("work", true, 21);
    const completed = planPersonalLearning(goal([work, observation("check", false, 22)], [work]));
    expect(completed.current).toBeUndefined();
    expect(completed.steps.every((step) => step.proof?.kind === "work")).toBe(true);
    expect(planPersonalLearning(goal([], [], true)).current?.criterionId).toBe("b");
  });
});
