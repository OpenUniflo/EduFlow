import { stepSucceeded } from "../domain/v2/runData";
import type { WorkflowEventV2, WorkflowStepV2 } from "../domain/v2/types";
import type { BrowserStepStart } from "./executeBrowserWorkflow";

// Sequence numbers belong to transitions. A started and finished invocation
// shares one step, but each transition must advance the observation cursor.
export type BrowserStep = WorkflowStepV2 & { startSeq?: number; handlerSeq?:number; finishSeq?: number };

export function browserStepEvents(steps: BrowserStep[], createdAt: string, afterSeq: number) {
  const events: WorkflowEventV2[] = [];
  for (const [index, step] of steps.entries()) {
    const { stepId, runId, nodeId } = step;
    const base = { protocolVersion: "1" as const, runId, nodeId, stepId };
    if (step.startSeq !== undefined && step.startSeq > afterSeq) {
      events.push({ ...base, eventId: stepId + ":start", seq: step.startSeq, type: "step.started",
        occurredAt: step.startedAt ?? createdAt, payload: null });
    }
    if(step.recovery && step.handlerSeq && step.handlerSeq>afterSeq)events.push({...base,eventId:stepId+":handled",seq:step.handlerSeq,type:"node.handler.completed",occurredAt:step.finishedAt??createdAt,payload:{failureOutlet:step.recovery.mode==="failure",error:step.recovery}});
    const seq = step.finishSeq ?? index + 1; // Older runs stored one event per finished step.
    if (step.status === "running" || seq <= afterSeq) continue;
    const type = stepSucceeded(step) ? "step.completed" : "step." + step.status;
    events.push({ ...base, eventId: stepId, seq, type, occurredAt: step.finishedAt ?? createdAt, payload: step.output ?? null });
  }
  return events.sort((a, b) => a.seq - b.seq);
}

export class BrowserStepTrace {
  readonly steps: BrowserStep[];
  constructor(private readonly runId: string, steps: BrowserStep[], public lastSeq: number) {
    this.steps = [...steps];
  }

  start(identity: BrowserStepStart) {
    this.steps.push({ ...identity, runId: this.runId, invocation: this.steps.length + 1, attempt: 1,
      status: "running", startedAt: new Date().toISOString(), startSeq: ++this.lastSeq });
  }

  finish(stepId: string, status: "success" | "failed" | "interrupted" | "cancelled", details: Partial<WorkflowStepV2> = {}) {
    const index = this.steps.findIndex(step => step.stepId === stepId && step.status === "running");
    if (index < 0) return;
    const step = { ...this.steps[index], ...details, ...(details.recovery?{handlerSeq:++this.lastSeq}:{}), status, finishedAt: new Date().toISOString(), finishSeq: ++this.lastSeq };
    this.steps[index] = step;
    return step;
  }

  closeActive(status: "cancelled" | "interrupted") {
    for (const step of this.steps) {
      if (step.status === "running") this.finish(step.stepId, status);
    }
  }
}
