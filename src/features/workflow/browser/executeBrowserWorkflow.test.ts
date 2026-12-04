import { describe, expect, it, vi } from "vitest";
import { createAuthoringNode } from "../domain/v2/authoring";
import { createNodeV2, createWorkflowV2, stateBinding } from "../domain/v2/factory";
import type { JsonSchema, WorkflowTool } from "../domain/v2/types";
import * as browserModel from "@/shared/browser/modelClient";
import { checkBrowserWorkflow, executeBrowserWorkflow, type BrowserCheckpoint } from "./executeBrowserWorkflow";

describe("browser workflow", () => {
  it("routes locally and writes validated output", async () => {
    const definition = createWorkflowV2();
    const start = createNodeV2("core.start", "start");
    const route = createNodeV2("core.router", "route");
    route.config = {
      defaultOutlet: "default",
      cases: [{ id: "positive", priority: 1, predicate: {
        op: "gt", left: { source: "input", pointer: "/amount", onMissing: { mode: "error" } },
        right: { source: "literal", value: 0 },
      } }],
    };
    const add = createNodeV2("core.transform", "add");
    add.config = { operationRef: "core.add" };
    add.inputs = { left: { source: "input", pointer: "/amount", onMissing: { mode: "error" } }, right: { source: "literal", value: 3 } };
    add.writes = { sum: "/value" };
    definition.inputSchema = { type: "object", properties: { amount: { type: "number" } }, required: ["amount"] };
    definition.outputSchema = { type: "object", properties: { sum: { type: "number" } }, required: ["sum"] };
    definition.state.schema = { type: "object", properties: { sum: { type: "number" } }, additionalProperties: false };
    definition.state.initial = { sum: 0 };
    definition.outputBindings = { sum: { source: "state", pointer: "/sum", onMissing: { mode: "error" } } };
    definition.nodes = [start, route, add, createNodeV2("core.end", "end")];
    definition.transitions = [
      { id: "1", from: "start", outlet: "next", to: "route" },
      { id: "2", from: "route", outlet: "positive", to: "add" },
      { id: "3", from: "route", outlet: "default", to: "end" },
      { id: "4", from: "add", outlet: "next", to: "end" },
    ];
    const visits: string[] = [];
    const result = await executeBrowserWorkflow(definition, { amount: 4 }, undefined, new AbortController().signal, (visit) => visits.push(visit.nodeId));
    expect(result.output).toEqual({ sum: 7 });
    expect(visits).toEqual(["start", "route", "add", "end"]);
  });

  it("merges the model message output declared by existing templates", async () => {
    const provider = vi.spyOn(browserModel, "streamBrowserModel").mockResolvedValueOnce({ text: "A token is a unit of input.", inputTokens: 4, outputTokens: 7, totalTokens: 11, toolCalls: [] });
    try {
      const definition = createWorkflowV2();
      const model = createNodeV2("core.llm", "model");
      model.writes = { history: "/messages", answer: "/text" };
      model.config = { ...model.config, prompt: { system: [], messages: [{ role: "user", content: [{ type: "text", text: "What is a token?" }] }] } };
      definition.nodes.splice(1, 0, model);
      definition.transitions = [
        { id: "start-model", from: "start", outlet: "next", to: "model" },
        { id: "model-end", from: "model", outlet: "next", to: "end" },
      ];
      definition.state = {
        schema: { type: "object", properties: { history: { type: "array" }, answer: { type: "string" } }, additionalProperties: false },
        initial: { history: [] }, inputBindings: {}, reducers: { history: { name: "messages", version: 1 } },
      };
      const actual = await executeBrowserWorkflow(definition, {}, { endpoint: "https://example.com/v1", model: "sample", key: "" }, new AbortController().signal);
      expect(actual.state.history).toEqual([expect.objectContaining({ role: "assistant", content: [{ type: "text", text: "A token is a unit of input." }] })]);
      expect(actual.state.answer).toBe("A token is a unit of input.");
    } finally { provider.mockRestore(); }
  });

  it("rejects a model node without a browser configuration", () => {
    const definition = createWorkflowV2();
    definition.nodes.push(createNodeV2("core.llm", "model"));
    expect(() => checkBrowserWorkflow(definition)).toThrow("配置本机 AI 模型");
  });

  it("resumes a confirmed run from a serialized checkpoint without resending its earlier request", async () => {
    const graph = createWorkflowV2();
    const tool: WorkflowTool = { ref: "local:test:lookup", name: "Lookup", inputSchema: { type: "object" }, contractDigest: "verified" };
    const lookup = createNodeV2("core.tool", "lookup");
    lookup.config = { toolRef: tool.ref, contractDigest: tool.contractDigest };
    lookup.writes = { found: "/result" };
    const confirm = createAuthoringNode("core.confirm", "confirm");
    confirm.config = { authoring: { interrupt: {
      title: "确认结果", schema: { type: "object", properties: { suffix: { type: "string" } }, required: ["suffix"] },
      resumeWrites: { suffix: "/suffix" },
    } } };
    const format = createAuthoringNode("core.function", "format");
    format.config = { implementation: "code", language: "javascript",
      code: "function process(input) { return { output: input.found + input.suffix }; }" };
    format.inputs = { found: stateBinding("/found"), suffix: stateBinding("/suffix") };
    format.writes = { answer: "/output" };
    graph.state.schema = { type: "object", properties: { found: { type: "string" }, suffix: { type: "string" }, answer: { type: "string" } }, additionalProperties: false };
    graph.outputSchema = { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] };
    graph.outputBindings = { answer: stateBinding("/answer") };
    graph.nodes.splice(1, 0, lookup, confirm, format);
    graph.transitions = graph.nodes.slice(1).map((node, index) => ({
      id: node.id, from: graph.nodes[index].id, outlet: "next", to: node.id,
    }));
    const executeTool = vi.fn().mockResolvedValue({ result: "sample" });
    let waiting: BrowserCheckpoint | undefined;
    const options = { tools: [tool], executeTool };
    const paused = await executeBrowserWorkflow(graph, {}, undefined, new AbortController().signal, undefined, {},
      { ...options, onWaiting: checkpoint => { waiting = structuredClone(checkpoint); } });
    expect(paused.waiting?.nodeId).toBe("confirm");
    const resumed = await executeBrowserWorkflow(graph, {}, undefined, new AbortController().signal, undefined, {},
      { ...options, checkpoint: waiting, answer: { suffix: " text" } });
    expect(resumed.output).toEqual({ answer: "sample text" });
    expect(executeTool).toHaveBeenCalledTimes(1);
  });

  it("passes the model's own tool call and the matching result back as SDK messages", async () => {
    const tool: WorkflowTool = { ref: "local:test:lookup", name: "Lookup", inputSchema: { type: "object" }, contractDigest: "verified" };
    const first = createNodeV2("core.llm", "plan");
    first.config = { ...first.config, allowedToolRefs: [tool.ref] };
    first.writes = { pendingCalls: "/toolCalls", history: "/messages" };
    const dispatch = createNodeV2("core.tool_dispatch", "dispatch");
    dispatch.config.allowedToolRefs = [tool.ref];
    dispatch.writes = { history: "/toolMessages" };
    const last = createNodeV2("core.llm", "report");
    last.inputs = { history: stateBinding("/history") };
    last.config.prompt = { messages: [] };
    const graph = createWorkflowV2();
    graph.state = {
      schema: { type: "object", properties: { pendingCalls: { type: "array" }, history: { type: "array" }, answer: { type: "string" } } },
      initial: { history: [] }, inputBindings: {}, reducers: { history: { name: "messages", version: 1 } },
    };
    graph.nodes.splice(1, 0, first, dispatch, last);
    graph.transitions = graph.nodes.slice(1).map((node, index) => ({
      id: node.id, from: graph.nodes[index].id, outlet: "next", to: node.id,
    }));
    const usage = { inputTokens: 4, outputTokens: 7, totalTokens: 11 };
    const provider = vi.spyOn(browserModel, "streamBrowserModel")
      .mockResolvedValueOnce({ ...usage, text: "", toolCalls: [{ id: "call-a", name: "edu_verified_lookup", arguments: { key: "sample" } }] })
      .mockResolvedValueOnce({ ...usage, text: "Found the sample", toolCalls: [] });
    try {
      const executeTool = vi.fn().mockResolvedValue({ result: { found: true } });
      const actual = await executeBrowserWorkflow(graph, {}, { endpoint: "https://example.com/v1", model: "sample", key: "" },
        new AbortController().signal, undefined, {}, { tools: [tool], executeTool });
      expect(actual.state.answer).toBe("Found the sample");
      expect(executeTool).toHaveBeenCalledWith({ ref: tool.ref, digest: tool.contractDigest, input: { key: "sample" } }, expect.any(AbortSignal));
      expect(provider.mock.calls[1][0].messages).toEqual([
        { role: "assistant", content: [{ type: "tool-call", toolCallId: "call-a", toolName: "edu_verified_lookup", input: { key: "sample" } }] },
        { role: "tool", content: [{ type: "tool-result", toolCallId: "call-a", toolName: "edu_verified_lookup", output: { type: "text", value: '{"found":true}' } }] },
      ]);
    } finally { provider.mockRestore(); }
  });

  it("joins parallel writes and dispatches items into exact local child revisions before recording the result", async () => {
    const root = createWorkflowV2();
    root.workflowId = "root";
    const child = createWorkflowV2("Pinned child");
    child.workflowId = "child";
    child.revision = 2;
    const amount = { type: "number" };
    const schema = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: "object", properties, additionalProperties: false });
    const input = (pointer: string) => ({ source: "input" as const, pointer, onMissing: { mode: "error" as const } });
    const literal = (value: number | string) => ({ source: "literal" as const, value });
    child.inputSchema = schema({ value: amount });
    child.outputSchema = schema({ value: amount });
    child.outputBindings = { value: input("/value") };
    const fork = createAuthoringNode("control.fork", "fork");
    const join = createAuthoringNode("control.join", "join");
    join.config = { strategy: "all", waitFor: ["left", "right"] };
    const transform = (id: string, count: number) => ({
      ...createNodeV2("core.transform", id), inputs: { value: literal(count) }, writes: { sum: "/value" },
    });
    const send = createAuthoringNode("control.send", "send");
    send.config = { items: "/items", target: "child", itemKey: "item", concurrency: 2 };
    const call = createAuthoringNode("core.subgraph", "child");
    call.config = { workflowRef: { workflowId: "child", revision: 2 }, environmentRef: "browser" };
    call.inputs = { value: stateBinding("/item") };
    call.writes = { sum: "/value" };
    const progress = createAuthoringNode("core.progress", "progress");
    const put = createAuthoringNode("core.memory", "put");
    put.config.operation = "put";
    put.inputs = { value: stateBinding("/sum") };
    const get = createAuthoringNode("core.memory", "get");
    get.writes = { saved: "/value" };
    root.inputSchema = schema({ numbers: { type: "array", items: amount } });
    root.outputSchema = schema({ saved: amount });
    root.outputBindings = { saved: stateBinding("/saved") };
    root.state = {
      schema: schema({ items: { type: "array" }, sum: amount, saved: amount }),
      initial: { sum: 0 }, inputBindings: { items: input("/numbers") }, reducers: { sum: { name: "edu.sum", version: 1 } },
    };
    root.nodes.splice(1, 0, fork, transform("left", 2), transform("right", 3), join, send, call, progress, put, get);
    root.transitions = [
      ["start","next","fork"], ["fork","branch_1","left"], ["fork","branch_2","right"],
      ["left","next","join"], ["right","next","join"], ["join","next","send"],
      ["send","next","progress"], ["progress","next","put"], ["put","next","get"], ["get","next","end"],
    ].map(([from, outlet, to]) => ({ id: from + ":" + outlet, from, outlet, to }));
    let stored: number | undefined;
    const visited: string[] = [];
    const current = { ...child, revision: 3, outputBindings: { value: literal(200) } };
    const done = await executeBrowserWorkflow(root, { numbers: [4, 5, 6] }, undefined, new AbortController().signal,
      visit => visited.push([...visit.graphPath ?? [], visit.nodeId].join("/")), {}, {
        definitions: { "child@2": child, "child@3": current },
        memory: async request => {
          if (request.operation === "put") stored = Number(request.value);
          return { value: stored ?? null };
        },
      });
    expect(done.output).toEqual({ saved: 20 });
    expect(visited.filter(node => node === "child/end")).toHaveLength(3);
    expect(visited.indexOf("progress")).toBeGreaterThan(visited.lastIndexOf("child/end"));
    expect(visited.filter(node => node === "join")).toHaveLength(1);
  });
});
