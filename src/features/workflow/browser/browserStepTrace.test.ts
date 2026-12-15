import { describe, expect, it } from "vitest";
import { browserStepEvents, BrowserStepTrace, type BrowserStep } from "./browserStepTrace";
import { createNodeV2, createWorkflowV2 } from "../domain/v2/factory";
import { executeBrowserWorkflow } from "./executeBrowserWorkflow";

const identity = (stepId: string) => ({ stepId, nodeId: "lookup", graphPath: [] });

describe("browser step lifecycle", () => {
  it("observes a blocked tool before its response and completes the same invocation", async () => {
    const graph = createWorkflowV2();
    const node = createNodeV2("core.tool", "lookup");
    const tool = { ref: "fixture", contractDigest: "digest", name: "Fixture", inputSchema: { type: "object" } };
    node.config = { toolRef: tool.ref, contractDigest: tool.contractDigest };
    graph.nodes.splice(1, 0, node);
    graph.transitions = [{ id: "a", from: "start", to: "lookup", outlet: "next" }, { id: "b", from: "lookup", to: "end", outlet: "next" }];
    const trace = new BrowserStepTrace("run", [], 0);
    let release!: (value: {result: string}) => void;
    let entered!: () => void;
    const waiting = new Promise<void>(resolve => { entered = resolve; });
    const result = executeBrowserWorkflow(graph, {}, undefined, new AbortController().signal,
      visit => trace.finish(visit.stepId, "success", {output: visit.output}), {}, {
        tools: [tool], onStepStart: step => trace.start(step),
        executeTool: () => new Promise(resolve => { release = resolve; entered(); }),
      });
    await waiting;
    const active = trace.steps.find(step => step.nodeId === "lookup")!;
    expect(active.status).toBe("running");
    const cursor = trace.lastSeq;
    expect(browserStepEvents(trace.steps, "", cursor - 1).map(event => event.type)).toEqual(["step.started"]);
    release({ result: "ok" });
    await result;
    expect(trace.steps.filter(step => step.nodeId === "lookup")).toMatchObject([{ stepId: active.stepId, status: "success" }]);
    expect(browserStepEvents(trace.steps, "", cursor).map(event => event.type)).toEqual(["step.completed", "step.started", "step.completed"]);
  });

  it.each(["failed", "cancelled"] as const)("settles overlapping invocations once on %s", status => {
    const trace = new BrowserStepTrace("run", [], 0);
    trace.start(identity("one"));
    trace.start(identity("two"));
    trace.finish("two", status);
    trace.closeActive(status === "cancelled" ? "cancelled" : "interrupted");
    trace.closeActive("cancelled");
    expect(trace.steps.map(step => step.status)).toEqual([status === "cancelled" ? "cancelled" : "interrupted", status]);
    expect(browserStepEvents(trace.steps, "", 2).map(event => [event.seq, event.stepId])).toEqual([[3, "two"], [4, "one"]]);
    expect(trace.lastSeq).toBe(4);
  });

  it("preserves historic cursors when resuming a checkpoint from an older release", () => {
    const historic: BrowserStep = { ...identity("old"), runId: "run", invocation: 1, attempt: 1, status: "success" };
    const trace = new BrowserStepTrace("run", [historic], 1);
    trace.start(identity("new"));
    expect(browserStepEvents(trace.steps, "", 0).map(event => [event.seq, event.eventId])).toEqual([[1, "old"], [2, "new:start"]]);
  });
});
