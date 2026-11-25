import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JsonValue, WorkflowThreadV2 } from "../../domain/v2/types";
import { workflowApiV2 } from "../../application/v2/useWorkflowV2Controller";
import { workflowErrorMessage } from "../../repository/v2/WorkflowApiV2";
import {
  childHistoryState,
  childInterruptScopeIssue,
  childInterruptScopeRequest,
  interruptRequiresChildState,
  withInterruptState,
  type ChildHistoryResponse,
  type ChildInterruptScope,
  type InterruptScope,
  type WorkflowInterruptV2,
} from "./interruptScope";

type ScopeEntry = {
  generation: string;
  status: "loading" | "ready" | "failed";
  state?: JsonValue;
  message?: string;
};

function threadGeneration(thread: WorkflowThreadV2 | null): string {
  return thread ? [thread.threadId, thread.currentRunId, thread.checkpointId].join("\u0000") : "";
}

function failureMessage(reason: unknown): string {
  if (reason instanceof Error && (reason.message.startsWith("未找到此子图") || reason.message.startsWith("此子图"))) return reason.message;
  return `无法读取此子图的审核依据：${workflowErrorMessage(reason)}`;
}

/**
 * Reads each nested pending interrupt's exact child checkpoint once per
 * `(thread, currentRun, rootCheckpoint, child checkpointId, graph namespace)`.
 * The cached entry carries the generation so a previous Run/checkpoint can
 * never surface after the latest one changes or after a read fails.
 */
export function useInterruptScopes(thread: WorkflowThreadV2 | null) {
  const generation = threadGeneration(thread);
  const generationRef = useRef(generation);
  generationRef.current = generation;
  const requests = useMemo(() => {
    if (!thread) return [];
    const unique = new Map<string, ChildInterruptScope>();
    for (const interrupt of thread.interrupts) {
      const request = childInterruptScopeRequest(thread, interrupt);
      if (request && !unique.has(request.key)) unique.set(request.key, request);
    }
    return [...unique.values()];
  }, [thread]);
  const signature = requests.map(request => request.key).join("\u0001");
  const requestsRef = useRef(requests);
  requestsRef.current = requests;
  const [entries, setEntries] = useState<Record<string, ScopeEntry>>({});
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const inflight = useRef(new Map<string, Promise<void>>());
  const [retryToken, setRetryToken] = useState(0);

  // Drop data from the previous Run/checkpoint even if an identical child key
  // somehow appears later; scopeFor also checks the entry generation.
  useEffect(() => {
    setEntries(current => {
      const kept = Object.fromEntries(Object.entries(current).filter(([, entry]) => entry.generation === generation));
      return Object.keys(kept).length === Object.keys(current).length ? current : kept;
    });
  }, [generation]);

  useEffect(() => {
    for (const request of requestsRef.current) {
      const existing = entriesRef.current[request.key];
      if (existing?.generation === generation && existing.status === "ready") continue;
      const token = `${generation}\u0000${request.key}`;
      if (inflight.current.has(token)) continue;
      setEntries(current => {
        const prior = current[request.key];
        if (prior?.generation === generation && prior.status === "ready") return current;
        return { ...current, [request.key]: { generation, status: "loading" } };
      });
      const task = Promise.resolve()
        .then(() => workflowApiV2.p5<ChildHistoryResponse>({
          action: "history",
          threadId: request.threadId,
          namespace: request.namespace,
          graphPath: request.graphPath,
          checkpointId: request.checkpointId,
        }))
        .then(response => {
          const state = childHistoryState(request, response);
          if (generationRef.current !== generation) return;
          setEntries(current => ({ ...current, [request.key]: { generation, status: "ready", state } }));
        })
        .catch(reason => {
          if (generationRef.current !== generation) return;
          setEntries(current => ({ ...current, [request.key]: { generation, status: "failed", message: failureMessage(reason) } }));
        })
        .finally(() => { inflight.current.delete(token); });
      inflight.current.set(token, task);
    }
  }, [generation, retryToken, signature]);

  const scopeFor = useCallback((interrupt: WorkflowInterruptV2): InterruptScope => {
    if (interrupt.breakpoint) return { status: "not-required" };
    if (!interruptRequiresChildState(interrupt)) return { status: "root" };
    const issue = childInterruptScopeIssue(interrupt);
    if (issue) return { status: "failed", message: issue };
    if (!thread) return { status: "loading" };
    const request = childInterruptScopeRequest(thread, interrupt);
    if (!request) return { status: "failed", message: "无法定位此子图的检查点范围。" };
    const entry = entries[request.key];
    if (!entry || entry.generation !== generation) return { status: "loading" };
    if (entry.status === "ready" && entry.state !== undefined) {
      return { status: "ready", state: entry.state, thread: withInterruptState(thread, entry.state) };
    }
    if (entry.status === "failed") return { status: "failed", message: entry.message ?? "无法读取此子图的审核依据。" };
    return { status: "loading" };
  }, [entries, generation, thread]);

  const retry = useCallback(() => {
    setEntries(current => Object.fromEntries(Object.entries(current).filter(([, entry]) => entry.status !== "failed")));
    setRetryToken(value => value + 1);
  }, []);

  return { scopeFor, retry };
}
