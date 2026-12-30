import { describe, expect, it, vi } from "vitest";
import { createAuthoringNode } from "../domain/v2/authoring";
import { expandRunDefinition } from "../domain/v2/runReferences";
import { subgraphInvocationDetails } from "../editor/v2/subgraphInvocations";
import { BrowserStepTrace } from "./browserStepTrace";
import { createNodeV2, createWorkflowV2, stateBinding } from "../domain/v2/factory";
import type { JsonSchema, WorkflowTool } from "../domain/v2/types";
import { browserModelBindingKey } from "@/shared/browser/modelProviderStore";
import * as browserModel from "@/shared/browser/streamBrowserModel";
import { checkBrowserWorkflow, executeBrowserNodeTest, executeBrowserWorkflow, type BrowserCheckpoint } from "./executeBrowserWorkflow";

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

  it("routes the same model name to two independently bound browser providers", async () => {
    const provider = vi.spyOn(browserModel, "streamBrowserModel").mockResolvedValue({ text: "OK", inputTokens: 1, outputTokens: 1, totalTokens: 2, toolCalls: [] });
    try {
      const definition = createWorkflowV2();
      const nodes = ["first", "second"].map(id => createNodeV2("core.llm", id));
      for (const node of nodes) {
        node.config = { ...node.config, providerRef: node.id, modelRef: "shared" };
        node.writes = {};
      }
      definition.nodes.splice(1, 0, ...nodes);
      definition.transitions = [
        { id: "1", from: "start", outlet: "next", to: "first" },
        { id: "2", from: "first", outlet: "next", to: "second" },
        { id: "3", from: "second", outlet: "next", to: "end" },
      ];
      const models = Object.fromEntries(nodes.map(node => [
        browserModelBindingKey(node.id, "shared"), { endpoint: `https://${node.id}.example/v1`, key: "", model: "shared" },
      ]));
      await executeBrowserWorkflow(definition, {}, undefined, new AbortController().signal, undefined, undefined, { models });
      expect(provider.mock.calls.map(([options]) => options.configuration.endpoint)).toEqual(["https://first.example/v1", "https://second.example/v1"]);
      delete models[browserModelBindingKey("second", "shared")];
      expect(() => checkBrowserWorkflow(definition, undefined, { models })).toThrow("模型不可用");
    } finally { provider.mockRestore(); }
  });

  it("tests only the selected function using an independent state snapshot", async () => {
    const definition = createWorkflowV2();
    const node = createAuthoringNode("core.function", "format");
    node.config = { implementation: "code", language: "javascript",
      code: "function process(input, context) { return { result: input.value + context.environment.suffix }; }" };
    node.inputs = { value: stateBinding("/answer") };
    node.writes = { answer: "/result" };
    definition.state = { schema: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] },
      initial: { answer: "original" }, inputBindings: {}, reducers: {} };
    definition.nodes.push(node, createNodeV2("core.llm", "unconfigured"));
    const before = { answer: "lookup" };
    const result = await executeBrowserNodeTest(definition, node.id, {}, before, { suffix: " done" }, false, new AbortController().signal);
    expect(result).toMatchObject({ output: { result: "lookup done" }, writes: { answer: "lookup done" },
      stateBefore: { answer: "lookup" }, stateAfter: { answer: "lookup done" } });
    expect(before).toEqual({ answer: "lookup" });
    expect(definition.state.initial).toEqual({ answer: "original" });
  });

  it("requires confirmation before testing a tool that might change external data", async () => {
    const definition = createWorkflowV2();
    const tool: WorkflowTool = { ref: "test", name: "Change fixture", inputSchema: { type: "object" },
      contractDigest: "verified", declaredReadOnly: false };
    const node = createNodeV2("core.tool", "one");
    node.config = {toolRef: tool.ref, contractDigest: tool.contractDigest};
    node.writes = {};
    definition.nodes.push(node);
    const executeTool = vi.fn().mockResolvedValue({ result: true });
    const options = { tools: [tool], executeTool };
    await expect(executeBrowserNodeTest(definition, node.id, {}, {}, {}, false, new AbortController().signal, options)).rejects.toThrow("先勾选");
    expect(executeTool).not.toHaveBeenCalled();
    await expect(executeBrowserNodeTest(definition, node.id, {}, {}, {}, true, new AbortController().signal, options)).resolves.toMatchObject({output: {result: true}});
    expect(executeTool).toHaveBeenCalledTimes(1);
  });

  it("rejects a model node without a browser configuration", () => {
    const definition = createWorkflowV2();
    definition.nodes.push(createNodeV2("core.llm", "model"));
    expect(() => checkBrowserWorkflow(definition)).toThrow("配置本机 AI 模型");
  });

  it("checks a pinned child tool only when a run reaches the tool", async () => {
    const root = createWorkflowV2();
    root.workflowId = "root";
    root.revision = 1;
    root.inputSchema = { type: "object", properties: { lookup: { type: "boolean" } }, required: ["lookup"] };
    const child = createWorkflowV2();
    child.workflowId = "child";
    child.revision = 2;
    const router = createNodeV2("core.router", "route");
    router.config = {
      defaultOutlet: "skip",
      cases: [{
        id: "lookup", priority: 1, predicate: {
          op: "eq", left: { source: "input", pointer: "/lookup", onMissing: { mode: "error" } },
          right: { source: "literal", value: true },
        },
      }],
    };
    const call = createNodeV2("core.subgraph", "call");
    call.config = { workflowRef: { workflowId: "child", revision: 2 }, environmentRef: "browser" };
    const lookup = createNodeV2("core.tool", "lookup");
    lookup.label = "Look up public evidence";
    const tool: WorkflowTool = { ref: "fixture:public-search", name: "Lookup", inputSchema: { type: "object" }, contractDigest: "digest" };
    lookup.config = { toolRef: tool.ref, contractDigest: tool.contractDigest };
    lookup.writes = {};
    root.nodes.splice(1, 0, router, call);
    root.transitions = [
      { id: "a", from: "start", outlet: "next", to: "route" },
      { id: "b", from: "route", outlet: "lookup", to: "call" },
      { id: "c", from: "route", outlet: "skip", to: "end" },
      { id: "d", from: "call", outlet: "next", to: "end" },
    ];
    child.nodes.splice(1, 0, lookup);
    child.transitions = [
      { id: "a", from: "start", outlet: "next", to: lookup.id },
      { id: "b", from: lookup.id, outlet: "next", to: "end" },
    ];
    const executeTool = vi.fn().mockResolvedValue({ result: "evidence" });
    const definitions = { "child@2": child };
    const signal = new AbortController().signal;
    const options = { definitions, executeTool };
    expect(() => checkBrowserWorkflow(root, undefined, options)).not.toThrow();
    expect(() => checkBrowserWorkflow(child)).toThrow("Look up public evidence");
    await executeBrowserWorkflow(root, { lookup: false }, undefined, signal, undefined, {}, options);
    expect(executeTool).not.toHaveBeenCalled();
    await expect(executeBrowserWorkflow(root, { lookup: true }, undefined, signal, undefined, {}, options))
      .rejects.toThrow("Look up public evidence");
    expect(executeTool).not.toHaveBeenCalled();
    await executeBrowserWorkflow(root, { lookup: true }, undefined, signal, undefined, {}, { ...options, tools: [tool] });
    expect(executeTool).toHaveBeenCalledTimes(1);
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
      expect(executeTool).toHaveBeenCalledWith({ dynamic:true, ref: tool.ref, digest: tool.contractDigest, input: { key: "sample" } }, expect.any(AbortSignal));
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
    const trace = new BrowserStepTrace("run", [], 0);
    const done = await executeBrowserWorkflow(root, { numbers: [4, 5, 6] }, undefined, new AbortController().signal,
      visit => {
        visited.push([...visit.graphPath ?? [], visit.nodeId].join("/"));
        trace.finish(visit.stepId, "success", { input: visit.input, output: visit.output });
      }, {}, {
        onStepStart: step => trace.start(step),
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

    const snapshot = { available: true, environments: [], targets: [
      { workflowId: child.workflowId, revision: 2, environmentRef: "browser", name: child.name, definition: child },
    ] };
    const calls = subgraphInvocationDetails(trace.steps, expandRunDefinition(root, snapshot), snapshot);
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map(call => call.taskId)).size).toBe(3);
    for (const call of calls) {
      expect(call.graphPath).toEqual(["child"]);
      expect(call.namespace).toBe(encodeURIComponent(JSON.stringify(["child"])));
      expect(call.taskId).toBe(call.callStep?.stepId);
      expect(call.steps.map(step => step.nodeId)).toEqual(["start", "end"]);
      expect(call.target).toBe(snapshot.targets[0]);
      expect(call.declaredTarget).toEqual({ workflowId: "child", revision: 2, environmentRef: "browser" });
    }
    expect(calls.map(call => call.output)).toEqual(expect.arrayContaining([{ value: 4 }, { value: 5 }, { value: 6 }]));
  });
});
