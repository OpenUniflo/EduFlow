
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PersonalGoalRoute } from "./PersonalGoalRoute";
import { planPersonalLearning, type PersonalLearningEvidence } from "@/shared/learning/personalLearning";
import { NAVIGATION_POLICY_VERSION, type NavigationDecision } from "@/shared/learning/navigation";

vi.mock("@/shared/api/apiClient", () => ({ apiRequest: vi.fn(async () => ({ recorded: true })) }));

function decision(evidence: PersonalLearningEvidence[]): NavigationDecision {
  const personalLearning = planPersonalLearning({
    courseId: "course", assignmentId: "practice", title: "对照练习",
    criteria: [
      { criterionId: "a", version: 1, nodeId: "node-a", title: "控制变量", blocked: false, resourceCoverage: { learning: false, independentCheck: false }, activities: [], evidence },
      { criterionId: "b", version: 1, nodeId: "node-b", title: "结论可追溯", blocked: false, evidence: [],
        activities: [
          { pathId: "case", revision: 1, title: "看案例", purpose: "example" },
          { pathId: "guided", revision: 1, title: "跟着做", purpose: "guided" },
          { pathId: "check", revision: 1, title: "独立检查", purpose: "check" },
        ] },
    ],
  });
  return {
    courseId: "course", decisionId: "decision-" + evidence[evidence.length - 1]?.id, decidedAt: "", policyVersion: NAVIGATION_POLICY_VERSION,
    path: [], skippedNodeIds: [], nextAction: { resourceKind: "course", kind: "next", reason: "", reasonCode: "" },
    personalLearning: [personalLearning],
  };
}
describe("PersonalGoalRoute", () => {
  const element = document.createElement("div");
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.body.append(element);
    root = createRoot(element);
  });
  afterEach(() => {
    act(() => root.unmount());
    element.remove();
    vi.unstubAllGlobals();
  });
  const render = (evidence: PersonalLearningEvidence[]) =>
    act(() => root.render(<MemoryRouter><PersonalGoalRoute decision={decision(evidence)} /></MemoryRouter>));
  it("lists missing published activities and checks only for unproved standards", () => {
    render([]);
    expect(element.textContent).toContain("查看资源缺口（1 项标准）");
    expect(element.textContent).toContain("缺少对应教学活动、缺少独立检查");
    render([{ kind: "work", id: "proof", at: "2026-11-21", explanation: "独立提交", passed: true }]);
    expect(element.textContent).not.toContain("查看资源缺口");
  });
  it("shows proof and current activity links on the home route, then uses the freshly read reason", () => {
    render([{ kind: "work", id: "r1", at: "2026-11-20", explanation: "作品的实验表", passed: true }]);
    expect(element.querySelector('p[role="status"]')?.textContent).toContain("作品评价");
    expect(element.textContent).toContain("由作品证明 · 已免学");
    expect(element.textContent).toContain("换一种学法");
    expect(element.querySelector('a[href*="pathId=check"]')?.getAttribute("href")).toBe("/learn/micro/node-b?courseId=course&pathId=check");
    render([{ kind: "check", id: "r2", at: "2026-11-21", explanation: "已独立通过", passed: true }]);
    expect(element.querySelector('p[role="status"]')?.textContent).toContain("独立检查");
    expect(element.textContent).toContain("由检查证明");
  });
});
