import { describe, expect, it } from "vitest";
import { assignmentStatusPresentation, pendingAiEvaluation } from "@/shared/learning/assignmentPresentation";
import { practiceLifecycle } from "@/shared/learning/practiceLifecycle";

describe("hasStartedAssignment", () => {
  it("treats an untouched or absent assignment as not started", () => {
    for (const status of [undefined, "not_started", "not-started"]) {
      expect(practiceLifecycle(status)).toMatchObject({ canStart: true, canSubmit: false, viewOnly: false });
      expect(assignmentStatusPresentation(status).label).toBe("未开始");
    }
  });

  it("treats every real lifecycle state as started", () => {
    for (const status of ["started", "in-progress", "needs_revision"]) {
      expect(practiceLifecycle(status)).toMatchObject({ canSubmit: true, viewOnly: false });
    }
    for (const status of ["submitted", "accepted", "completed"]) {
      expect(practiceLifecycle(status)).toMatchObject({ canStart: false, viewOnly: true });
    }
  });
});

describe("practiceStatusView", () => {
  it("never calls accepted or revising work in progress", () => {
    expect(assignmentStatusPresentation("accepted", { evaluator: "ai", status: "succeeded" }).label).toBe("已通过");
    expect(assignmentStatusPresentation("needs_revision", { evaluator: "ai" }).label).toBe("需要修改");
  });

  it("distinguishes AI evaluation from teacher review", () => {
    expect(pendingAiEvaluation("running").label).toBe("评价中");
    expect(assignmentStatusPresentation("submitted", { evaluator: "teacher" }).label).toBe("待老师评价");
    expect(assignmentStatusPresentation("submitted", { evaluator: "ai", status: "handed_off" }).label).toBe("待老师评价");
  });

  it("keeps a real started state separate from submitted states", () => {
    expect(assignmentStatusPresentation("started").label).toBe("进行中");
    expect(assignmentStatusPresentation(undefined).label).toBe("未开始");
  });
});
