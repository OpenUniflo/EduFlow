// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkflowThreadV2 } from "../../domain/v2/types";
import { useInterruptScopes } from "./useInterruptScopes";

const api = vi.hoisted(() => ({ p5: vi.fn() }));

vi.mock("../../application/v2/useWorkflowV2Controller", () => ({ workflowApiV2: api }));
vi.mock("../../repository/v2/WorkflowApiV2", () => ({
  workflowErrorMessage: (reason: unknown) => reason instanceof Error ? reason.message : "读取失败",
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const childInterrupt = {
  id: "child",
  nodeId: "approve",
  title: "选择候选",
  schema: { type: "object" as const },
  graphPath: ["call"],
  namespace: "parent-task|child-task",
  checkpointId: "child-cp",
};
const thread: WorkflowThreadV2 = {
  threadId: "thread",
  workflowId: "workflow",
  revision: 1,
  status: "waiting",
  currentRunId: "run",
  checkpointId: "root-cp",
  state: { root: "root" },
  stateVersion: 1,
  interrupts: [childInterrupt],
  updatedAt: "2026-11-21T00:00:00Z",
  nodeExecutions: 0,
  toolCalls: 0,
  computeMs: 0,
};

let latest: ReturnType<typeof useInterruptScopes> | undefined;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function Probe({ value }: { value: WorkflowThreadV2 }) {
  latest = useInterruptScopes(value);
  return null;
}

async function render(value: WorkflowThreadV2) {
  await act(async () => { root.render(<Probe value={value} />); });
  await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 0)); });
}

beforeEach(() => {
  latest = undefined;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  api.p5.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it("reads the exact child checkpoint once and exposes immutable scoped State", async () => {
  api.p5.mockResolvedValueOnce({ items: [{ checkpointId: "child-cp", namespace: "parent-task", state: { candidates: ["A"] } }] });
  await render(thread);
  expect(api.p5).toHaveBeenCalledTimes(1);
  expect(api.p5).toHaveBeenCalledWith({ action: "history", threadId: "thread", namespace: "parent-task", graphPath: ["call"], checkpointId: "child-cp" });
  const scope = latest!.scopeFor(childInterrupt);
  expect(scope.status).toBe("ready");
  if (scope.status === "ready") {
    expect(scope.thread.state).toEqual({ candidates: ["A"] });
    expect(scope.thread).not.toBe(thread);
  }
  expect(thread.state).toEqual({ root: "root" });
});

it("keeps a failed read blocked, then retries the same exact scope", async () => {
  api.p5.mockRejectedValueOnce(new Error("CHECKPOINT_MISSING"));
  await render(thread);
  expect(latest!.scopeFor(childInterrupt).status).toBe("failed");
  api.p5.mockResolvedValueOnce({ items: [{ checkpointId: "child-cp", namespace: "parent-task", state: { candidates: ["B"] } }] });
  await act(async () => { latest!.retry(); });
  await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 0)); });
  const scope = latest!.scopeFor(childInterrupt);
  expect(scope.status).toBe("ready");
  if (scope.status === "ready") expect(scope.thread.state).toEqual({ candidates: ["B"] });
  expect(api.p5).toHaveBeenCalledTimes(2);
});

it("ignores a slower previous Run read after the latest Run/checkpoint is active", async () => {
  const threadA: WorkflowThreadV2 = { ...thread, currentRunId: "run-a", checkpointId: "root-a", interrupts: [{ ...childInterrupt, checkpointId: "a-cp" }] };
  const threadB: WorkflowThreadV2 = { ...thread, currentRunId: "run-b", checkpointId: "root-b", interrupts: [{ ...childInterrupt, checkpointId: "b-cp" }] };
  let releaseA: ((value: unknown) => void) | undefined;
  const pendingA = new Promise(resolve => { releaseA = resolve; });
  api.p5.mockImplementation((body: { checkpointId?: string }) => body.checkpointId === "a-cp"
    ? pendingA
    : Promise.resolve({ items: [{ checkpointId: "b-cp", namespace: "parent-task", state: { from: "b" } }] }));
  await act(async () => { root.render(<Probe value={threadA} />); });
  await act(async () => { await Promise.resolve(); });
  await act(async () => { root.render(<Probe value={threadB} />); });
  await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 0)); });
  const before = latest!.scopeFor(threadB.interrupts[0]);
  expect(before.status).toBe("ready");
  if (before.status === "ready") expect(before.thread.state).toEqual({ from: "b" });
  await act(async () => {
    releaseA!({ items: [{ checkpointId: "a-cp", namespace: "parent-task", state: { from: "a" } }] });
    await new Promise(resolve => window.setTimeout(resolve, 0));
  });
  const after = latest!.scopeFor(threadB.interrupts[0]);
  expect(after.status).toBe("ready");
  if (after.status === "ready") expect(after.thread.state).toEqual({ from: "b" });
});

it("does not read evidence for a nested static breakpoint", async () => {
  const breakpoint: WorkflowThreadV2 = { ...thread, interrupts: [{ ...childInterrupt, breakpoint: true }] };
  await render(breakpoint);
  expect(api.p5).not.toHaveBeenCalled();
  expect(latest!.scopeFor(breakpoint.interrupts[0]).status).toBe("not-required");
});
