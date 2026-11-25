import { describe, expect, it } from "vitest";
import type { WorkflowThreadV2 } from "../../domain/v2/types";
import {
  childGraphNamespace,
  childHistoryState,
  childInterruptScopeIssue,
  childInterruptScopeRequest,
  interruptRequiresChildState,
  interruptScopeThread,
  withInterruptState,
} from "./interruptScope";

const thread: WorkflowThreadV2 = {
  threadId: "thread",
  workflowId: "workflow",
  revision: 2,
  status: "waiting",
  currentRunId: "run",
  checkpointId: "root-checkpoint",
  state: { rootChoice: "root-only" },
  stateVersion: 3,
  interrupts: [],
  updatedAt: "2026-11-21T00:00:00Z",
  nodeExecutions: 1,
  toolCalls: 0,
  computeMs: 0,
};

const childInterrupt = {
  id: "interrupt-child",
  nodeId: "approve",
  title: "选择候选",
  schema: { type: "object" as const },
  graphPath: ["call-child"],
  namespace: "parent-task|child-task",
  checkpointId: "child-checkpoint",
};
const breakpointInterrupt = { ...childInterrupt, id: "interrupt-breakpoint", breakpoint: true };
const rootInterrupt = { ...childInterrupt, id: "interrupt-root", graphPath: undefined, namespace: undefined, checkpointId: undefined };

describe("child interrupt scope identity", () => {
  it("derives the SDK graph namespace by removing the last pipe segment", () => {
    expect(childGraphNamespace("parent|child")).toBe("parent");
    expect(childGraphNamespace("a|b|c")).toBe("a|b");
    expect(childGraphNamespace("only")).toBe("");
    expect(childGraphNamespace(undefined)).toBe("");
  });

  it("keys the read by thread, current Run, root checkpoint, child checkpoint and graph namespace", () => {
    const request = childInterruptScopeRequest(thread, childInterrupt)!;
    expect(request).toEqual({
      key: ["thread", "run", "root-checkpoint", "child-checkpoint", "parent-task"].join("\u0000"),
      threadId: "thread",
      currentRunId: "run",
      rootCheckpointId: "root-checkpoint",
      checkpointId: "child-checkpoint",
      namespace: "parent-task",
      graphPath: ["call-child"],
    });
  });

  it("does not read evidence for root waits or static breakpoints", () => {
    expect(interruptRequiresChildState(rootInterrupt)).toBe(false);
    expect(interruptRequiresChildState(breakpointInterrupt)).toBe(false);
    expect(interruptRequiresChildState(childInterrupt)).toBe(true);
    expect(childInterruptScopeRequest(thread, rootInterrupt)).toBeNull();
    expect(childInterruptScopeRequest(thread, breakpointInterrupt)).toBeNull();
  });

  it("rejects a nested wait without an exact child checkpoint or complete graph namespace", () => {
    expect(childInterruptScopeRequest(thread, { ...childInterrupt, checkpointId: undefined })).toBeNull();
    expect(childInterruptScopeIssue({ ...childInterrupt, checkpointId: undefined })).toContain("检查点");
    expect(childInterruptScopeIssue({ ...childInterrupt, namespace: undefined })).toContain("执行范围");
    expect(childInterruptScopeIssue({ ...childInterrupt, namespace: "only-one-task" })).toContain("不完整");
    expect(childInterruptScopeIssue(breakpointInterrupt)).toBeNull();
  });
});

describe("child interrupt history selection", () => {
  const request = childInterruptScopeRequest(thread, childInterrupt)!;

  it("accepts only the exact child checkpoint and namespace", () => {
    const state = childHistoryState(request, { items: [
      { checkpointId: "child-checkpoint", namespace: "other", state: { rootChoice: "wrong-namespace" } },
      { checkpointId: "other-checkpoint", namespace: "parent-task", state: { rootChoice: "wrong-checkpoint" } },
      { checkpointId: "child-checkpoint", namespace: "parent-task", state: { candidates: ["correct"] } },
    ] });
    expect(state).toEqual({ candidates: ["correct"] });
  });

  it("fails instead of falling back to another checkpoint or root state", () => {
    expect(() => childHistoryState(request, { items: [{ checkpointId: "root-checkpoint", namespace: "", state: thread.state }] })).toThrow("未找到此子图检查点");
    expect(() => childHistoryState(request, { items: [] })).toThrow("未找到此子图检查点");
    expect(() => childHistoryState(request, { items: [{ checkpointId: "child-checkpoint", namespace: "parent-task" }] })).toThrow("缺少流程数据");
    expect(childHistoryState(request, { items: [{ checkpointId: "child-checkpoint", namespace: "parent-task", state: null }] })).toBeNull();
  });
});

describe("scoped thread selection", () => {
  const childState = { candidates: [{ id: "child-only" }] };

  it("clones the thread with child State without mutating root thread", () => {
    const scoped = withInterruptState(thread, childState);
    expect(scoped).not.toBe(thread);
    expect(scoped.state).toEqual(childState);
    expect(thread.state).toEqual({ rootChoice: "root-only" });
    expect(interruptScopeThread(thread, { status: "ready", state: childState, thread: scoped }, childInterrupt)).toBe(scoped);
  });

  it("uses root State only for a root wait and never for a nested wait", () => {
    expect(interruptScopeThread(thread, { status: "root" }, rootInterrupt)).toBe(thread);
    expect(interruptScopeThread(thread, { status: "not-required" }, rootInterrupt)).toBe(thread);
    expect(interruptScopeThread(thread, { status: "not-required" }, breakpointInterrupt)).toBeNull();
    expect(interruptScopeThread(thread, { status: "loading" }, childInterrupt)).toBeNull();
    expect(interruptScopeThread(thread, { status: "failed", message: "读取失败" }, childInterrupt)).toBeNull();
  });
});
