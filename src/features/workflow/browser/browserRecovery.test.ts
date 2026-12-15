import { describe, expect, it, vi } from "vitest";
import {
  createNodeV2,
  createWorkflowV2,
  stateBinding,
} from "../domain/v2/factory";
import type { WorkflowTool } from "../domain/v2/types";
import {
  executeBrowserNodeTest,
  executeBrowserWorkflow,
} from "./executeBrowserWorkflow";
import { recovery } from "./browserRecovery";

function fixture() {
  const graph = createWorkflowV2();
  const step = createNodeV2("core.tool", "read");
  const tool: WorkflowTool = {
    ref: "fixture:lookup",
    name: "Lookup",
    declaredReadOnly: true,
    sideEffect: "read",
    contractDigest: "digest",
    inputSchema: { type: "object" },
  };
  step.config = {
    toolRef: tool.ref,
    contractDigest: tool.contractDigest,
    authoring: { failureOutlet: true, failureCodeField: "code" },
  };
  step.writes = { data: "/result" };
  graph.inputSchema = { type: "object" };
  graph.state.schema = {
    type: "object",
    properties: { code: { type: "string" }, data: { type: "string" } },
  };
  graph.state.initial = { data: "initial", code: "ok" };
  graph.nodes = [
    createNodeV2("core.start", "start"),
    step,
    createNodeV2("core.end", "end"),
  ];
  graph.transitions = [
    { id: "a", from: "start", outlet: "next", to: "read" },
    { id: "b", from: "read", outlet: "next", to: "end" },
    { id: "c", from: "read", outlet: "failure", to: "end" },
  ];
  graph.outputSchema = {
    type: "object",
    properties: { code: { type: "string" } },
  };
  graph.outputBindings = { code: stateBinding("/code") };
  const executeTool = vi.fn().mockRejectedValue({ httpStatus: 429 });
  return {
    graph,
    step,
    tool,
    options: { tools: [tool], executeTool },
    signal: new AbortController().signal,
  };
}
describe("browser fallback boundaries", () => {
  it("routes throttled reads without applying success writes", async () => {
    const { graph, options, signal } = fixture();
    const visit = vi.fn();
    const result = await executeBrowserWorkflow(
      graph,
      {},
      undefined,
      signal,
      visit,
      {},
      options,
    );
    expect(result.state).toMatchObject({
      data: "initial",
      code: "RATE_LIMITED",
    });
    expect(visit).toHaveBeenCalledWith(
      expect.objectContaining({
        recovery: expect.objectContaining({ mode: "failure", httpStatus: 429 }),
      }),
    );
  });
  it("leaves the selected node unexecuted for upstream debugging", async () => {
    const { graph, step, options, signal } = fixture();
    const result = await executeBrowserNodeTest(
      graph,
      step.id,
      {},
      {},
      {},
      false,
      signal,
      { ...options, stopBefore: step.id },
    );
    expect(result.stateAfter).toEqual(graph.state.initial);
    expect(options.executeTool).not.toHaveBeenCalled();
  });
  it("never masks auth errors, unconfirmed writes, cancellation or configuration errors", () => {
    const { tool, step, signal } = fixture();
    const tools = new Map([[tool.ref, tool]]);
    for (const error of [
      { httpStatus: 401 },
      { httpStatus: 403 },
      { httpStatus: 422 },
      new Error("invalid"),
    ])
      expect(recovery(step, tools, error, signal)).toBeUndefined();
    expect(
      recovery(step, tools, { kind: "network" }, AbortSignal.abort()),
    ).toBeUndefined();
    tool.declaredReadOnly = false;
    expect(recovery(step, tools, { kind: "network" }, signal)).toBeUndefined();
  });
  it("can collect unavailability through a read-only node test", async () => {
    const { step, graph, options, signal } = fixture();
    step.config.authoring = { collectStatus: true };
    step.writes = { code: "/status", data: "/result/value" };
    const result = await executeBrowserNodeTest(
      graph,
      step.id,
      {},
      graph.state.initial,
      {},
      false,
      signal,
      options,
    );
    expect(result.stateAfter).toEqual({ data: "initial", code: "unavailable" });
  });
});
