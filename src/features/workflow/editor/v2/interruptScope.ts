import type { JsonValue, WorkflowThreadV2 } from "../../domain/v2/types";

export type WorkflowInterruptV2 = WorkflowThreadV2["interrupts"][number];

/** The exact child checkpoint identity used to read one nested interrupt's State. */
export type ChildInterruptScope = {
  key: string;
  threadId: string;
  currentRunId: string;
  rootCheckpointId: string;
  checkpointId: string;
  namespace: string;
  graphPath: string[];
};

export type InterruptScope =
  | { status: "root" }
  | { status: "not-required" }
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; state: JsonValue; thread: WorkflowThreadV2 };

export type ChildHistoryItem = { checkpointId?: unknown; namespace?: unknown; state?: unknown };
export type ChildHistoryResponse = { items?: ChildHistoryItem[] };

/** The SDK graph namespace is the interrupt namespace without its final task segment. */
export function childGraphNamespace(namespace: string | undefined): string {
  if (!namespace) return "";
  return namespace.split("|").slice(0, -1).join("|");
}

export function interruptIsNested(interrupt: WorkflowInterruptV2): boolean {
  return Array.isArray(interrupt.graphPath) && interrupt.graphPath.length > 0;
}

export function interruptRequiresChildState(interrupt: WorkflowInterruptV2): boolean {
  return !interrupt.breakpoint && interruptIsNested(interrupt);
}

/** Debug breakpoints need no evidence; nested business waits need their exact child checkpoint. */
export function childInterruptScopeIssue(interrupt: WorkflowInterruptV2): string | null {
  if (!interruptRequiresChildState(interrupt)) return null;
  if (!interrupt.checkpointId?.trim()) return "此等待缺少子图检查点，无法核对审核依据。";
  if (!interrupt.namespace?.trim()) return "此等待缺少子图执行范围，无法核对审核依据。";
  if (!childGraphNamespace(interrupt.namespace)) return "此等待的子图执行范围不完整，无法核对审核依据。";
  return null;
}

export function childInterruptScopeRequest(thread: WorkflowThreadV2, interrupt: WorkflowInterruptV2): ChildInterruptScope | null {
  if (childInterruptScopeIssue(interrupt)) return null;
  if (!interruptRequiresChildState(interrupt)) return null;
  const checkpointId = interrupt.checkpointId!.trim();
  const namespace = childGraphNamespace(interrupt.namespace);
  const scope = {
    threadId: thread.threadId,
    currentRunId: thread.currentRunId,
    rootCheckpointId: thread.checkpointId,
    checkpointId,
    namespace,
    graphPath: [...(interrupt.graphPath ?? [])],
  };
  return { ...scope, key: [scope.threadId, scope.currentRunId, scope.rootCheckpointId, scope.checkpointId, scope.namespace].join("\u0000") };
}

/** Never mutate the root thread when a child scope replaces State. */
export function withInterruptState(thread: WorkflowThreadV2, state: JsonValue): WorkflowThreadV2 {
  return { ...thread, state };
}

/**
 * Resolve the thread a response form may read. Root State is authoritative only
 * for a root interrupt; a nested business wait must have its exact child State.
 */
export function interruptScopeThread(thread: WorkflowThreadV2, scope: InterruptScope, interrupt: WorkflowInterruptV2): WorkflowThreadV2 | null {
  if (scope.status === "ready") return scope.thread;
  if (scope.status === "root") return thread;
  if (scope.status === "not-required" && !interruptIsNested(interrupt)) return thread;
  return null;
}

/**
 * Select only the exact checkpoint and graph namespace. A missing/mismatched
 * item is a failure, never a signal to reuse the root thread's State.
 */
export function childHistoryState(request: ChildInterruptScope, response: ChildHistoryResponse): JsonValue {
  const items = Array.isArray(response?.items) ? response.items : [];
  const item = items.find(candidate => candidate
    && typeof candidate === "object"
    && candidate.checkpointId === request.checkpointId
    && candidate.namespace === request.namespace);
  if (!item) throw new Error("未找到此子图检查点的流程数据。");
  if (!Object.prototype.hasOwnProperty.call(item, "state") || item.state === undefined) throw new Error("此子图检查点缺少流程数据。");
  return item.state as JsonValue;
}
