import { Annotation, END, START, StateGraph, messagesStateReducer } from "@langchain/langgraph/web";
import { HumanMessage, RemoveMessage } from "@langchain/core/messages";
import type { ModelMessage } from "ai";
import Ajv from "ajv";
import type { Binding, JsonSchema, JsonValue, Predicate, WorkflowDefinitionV2, WorkflowNodeV2, WorkflowTool } from "../domain/v2/types";
import { streamBrowserModel, type BrowserModelConfiguration } from "@/shared/browser/modelClient";
import { interactionResponseIssue, nodeAuthoring, nodeOutlets } from "../domain/v2/authoring";
import { workflowReferenceInNode } from "../domain/v2/workflowReferences";
import type { BrowserToolRequest } from "./browserToolTypes";

type RecordValue = Record<string, JsonValue>;
type Context = { input: JsonValue; state: RecordValue; environment: RecordValue };
export type BrowserWorkflowVisit = { nodeId: string; input: RecordValue; output: RecordValue; tokens?: number; graphPath?: string[] };
export const browserWorkflowCapabilities = [
  "core.start", "core.end", "core.transform", "core.router", "core.llm", "core.tool", "core.tool_dispatch",
  "core.confirm", "core.progress", "core.memory", "core.function", "core.subgraph", "control.fork", "control.join", "control.send",
];
const supported = new Set(browserWorkflowCapabilities);
const operations = new Set(["core.identity", "core.add", "core.concat", "core.record", "core.firstDefined", "core.decodeObject", "core.message", "core.reopenTextFields"]);
const ajv = new Ajv({ strict: false });

function record(value: JsonValue | undefined): RecordValue {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function pointer(value: JsonValue, path: string): JsonValue | undefined {
  if (!path) return value;
  if (!path.startsWith("/")) return undefined;
  let current: JsonValue | undefined = value;
  for (const encoded of path.slice(1).split("/")) {
    const key = encoded.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!current || typeof current !== "object" || !Object.prototype.hasOwnProperty.call(current, key)) return undefined;
    current = Array.isArray(current) ? current[Number(key)] : current[key];
  }
  return current;
}

function binding(value: Binding, context: Context): JsonValue {
  if (value.source === "literal") return value.value;
  const result = pointer(context[value.source], value.pointer);
  if (result !== undefined) return result;
  if (value.onMissing.mode === "default") return value.onMissing.value;
  throw new Error(`缺少输入 ${value.source} ${value.pointer}。`);
}

function bindings(entries: Record<string, Binding>, context: Context): RecordValue {
  return Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, binding(value, context)]));
}

function match(rule: Predicate, context: Context): boolean {
  switch (rule.op) {
    case "and": return rule.children.every(child => match(child, context));
    case "or": return rule.children.some(child => match(child, context));
    case "not": return !match(rule.child, context);
    case "exists": return pointer(context[rule.source], rule.pointer) !== undefined;
    case "nonEmpty": {
      const value = pointer(context[rule.source], rule.pointer);
      if (value === null || value === undefined) return false;
      return typeof value === "string" || Array.isArray(value) ? value.length > 0 : typeof value === "object" ? Object.keys(value).length > 0 : true;
    }
    default: {
      const comparison = rule as Extract<Predicate, { left: Binding }>;
      const left = binding(comparison.left, context);
      const right = binding(comparison.right, context);
      if (comparison.op === "eq" || comparison.op === "ne") {
        const equal = JSON.stringify(left) === JSON.stringify(right);
        return comparison.op === "eq" ? equal : !equal;
      }
      if (typeof left !== "number" || typeof right !== "number") return false;
      if (comparison.op === "gt") return left > right;
      if (comparison.op === "gte") return left >= right;
      if (comparison.op === "lt") return left < right;
      return left <= right;
    }
  }
}

function transform(operation: JsonValue, input: RecordValue): RecordValue {
  switch (operation) {
    case "core.identity": return { value: input.value ?? null };
    case "core.record": return input;
    case "core.message": return { messages: [{ id: crypto.randomUUID(), role: input.role === "system" ? "system" : "user", content: [{ type: "text", text: String(input.text ?? "") }] }] };
    case "core.reopenTextFields": {
      const values = record(input.values);
      const selected = Array.isArray(input.fields) ? input.fields : [];
      return { values: Object.fromEntries(Object.entries(record(input.fieldMap)).map(([field, name]) => {
        if (typeof name !== "string") throw new Error("文本字段映射无效。");
        return [name, selected.includes(field) ? "" : values[name] ?? ""];
      })) };
    }
    case "core.firstDefined": return { value: input.first || input.second || null };
    case "core.decodeObject": {
      const decoded = JSON.parse(String(input.value)) as JsonValue;
      if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) throw new Error("JSON 内容必须是对象。");
      return decoded;
    }
    case "core.add": {
      if (typeof input.left !== "number" || typeof input.right !== "number") throw new Error("加法节点需要两个数值。");
      return { value: input.left + input.right };
    }
    case "core.concat": {
      if (!Array.isArray(input.values) || !input.values.every(value => typeof value === "string")) throw new Error("拼接节点需要文本列表。");
      return { value: input.values.join(typeof input.separator === "string" ? input.separator : "") };
    }
    default: throw new Error("此转换操作尚未支持本机运行。");
  }
}

function render(value: JsonValue | undefined, input: RecordValue) {
  return Array.isArray(value) ? value.map((part) => {
    const segment = record(part);
    if (segment.type === "text" && typeof segment.text === "string") return segment.text;
    if (segment.type !== "param" || typeof segment.name !== "string" || !Object.prototype.hasOwnProperty.call(input, segment.name)) throw new Error("模型提示包含未绑定的参数。");
    const parameter = input[segment.name];
    return typeof parameter === "string" && segment.format !== "json" ? parameter : JSON.stringify(parameter);
  }).join("") : "";
}

const messageText = (value: JsonValue | undefined) => Array.isArray(value)
  ? value.map(record).filter(part => part.type === "text").map(part => String(part.text ?? "")).join("")
  : "";

function modelHistory(value: JsonValue | undefined): ModelMessage[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("模型的历史消息必须是列表。");
  return value.map(item => {
    const entry = record(item);
    const content = messageText(entry.content);
    if (entry.role === "user" || entry.role === "system") return { role: entry.role, content };
    if (entry.role === "assistant") {
      const calls = Array.isArray(entry.toolCalls) ? entry.toolCalls.map(record) : [];
      if (!calls.length) return { role: "assistant", content };
      return { role: "assistant", content: [
        ...(content ? [{ type: "text" as const, text: content }] : []),
        ...calls.map(call => {
          if (typeof call.id !== "string" || typeof call.name !== "string") throw new Error("模型历史中的工具调用缺少标识。");
          return { type: "tool-call" as const, toolCallId: call.id, toolName: call.name, input: call.arguments ?? call.input ?? {} };
        }),
      ] };
    }
    if (entry.role === "tool" && typeof entry.toolCallId === "string" && typeof entry.name === "string") {
      return { role: "tool", content: [{
        type: "tool-result", toolCallId: entry.toolCallId, toolName: entry.name, output: { type: "text", value: content },
      }] };
    }
    throw new Error("模型历史包含无效的消息。");
  });
}

function reduceField(name: string, previous: JsonValue | undefined, next: JsonValue): JsonValue {
  if (name === "replace") return next;
  if (name === "edu.sum" || name === "edu.max") {
    const prior = previous ?? 0;
    if (typeof prior === "number" && typeof next === "number") return name === "edu.sum" ? prior + next : Math.max(prior, next);
    throw new Error("数值合并需要两个数值。");
  }
  const prior = previous ?? [];
  if (!Array.isArray(prior) || !Array.isArray(next)) throw new Error("列表合并需要两个列表。");
  if (name === "append") return [...prior, ...next];
  if (name === "edu.unique") return [...new Map([...prior, ...next].map(item => [JSON.stringify(item), item])).values()];
  if (name === "messages") {
    const originals = new Map<string, RecordValue>();
    const adapt = (item: JsonValue) => {
      const itemRecord = record(item);
      const id = itemRecord.id;
      if (typeof id !== "string" || !id) throw new Error("消息缺少标识。");
      if (itemRecord.role === "remove") return new RemoveMessage({ id });
      originals.set(id, itemRecord);
      return new HumanMessage({ id, content: "" });
    };
    return messagesStateReducer(prior.map(adapt), next.map(adapt)).map(entry => originals.get(entry.id!)!);
  }
  throw new Error("此字段使用了当前不支持的合并规则。");
}

function size(value: JsonValue) { return new TextEncoder().encode(JSON.stringify(value)).length; }

export type BrowserMemoryRequest = {
  workflowId: string; scope: "workflow" | "shared"; operation: "get" | "put" | "delete";
  collection: string; key: string; ttlMinutes: number; value?: JsonValue;
};

type BrowserTask = { nodeId: string; from?: string; item?: RecordValue; groups: string[] };
type BrowserFrame = { workflow: string; input: JsonValue; state: RecordValue; tasks: BrowserTask[]; joins: Record<string, string[]>;
  graphPath: string[]; parent?: { task: BrowserTask; inputs: RecordValue }; ended: boolean };
export type BrowserInterrupt = {
  id: string; nodeId: string; title: string; schema: JsonSchema; graphPath: string[];
};
export type BrowserCheckpoint = {
  frames: BrowserFrame[]; visits: number; toolCalls: number; computeMs: number;
  waiting?: BrowserInterrupt; output?: JsonValue;
};
export type BrowserExecutionOptions = {
  tools?: WorkflowTool[]; definitions?: Record<string, WorkflowDefinitionV2>;
  checkpoint?: BrowserCheckpoint; answer?: JsonValue;
  onWaiting?: (checkpoint: BrowserCheckpoint) => void;
  executeTool?: (request: BrowserToolRequest, signal: AbortSignal) => Promise<RecordValue>;
  memory?: (request: BrowserMemoryRequest) => Promise<RecordValue>;
};

const workflowRevision = (id: string, revision: number) => `${id}@${revision}`;
function targetGraph(node: WorkflowNodeV2, definitions: NonNullable<BrowserExecutionOptions["definitions"]>) {
  const reference = workflowReferenceInNode(node);
  return reference?.environmentRef === "browser" ? definitions[workflowRevision(reference.workflowId, reference.revision)] : undefined;
}

function toolRefs(node: WorkflowNodeV2): string[] {
  return Array.isArray(node.config.allowedToolRefs) ? node.config.allowedToolRefs.filter((ref): ref is string => typeof ref === "string") : [];
}

export function checkBrowserWorkflow(definition: WorkflowDefinitionV2, configuration?: BrowserModelConfiguration, options: BrowserExecutionOptions = {}) {
  const definitions = options.definitions ?? {};
  const tools = new Map(options.tools?.map(tool => [tool.ref, tool]));
  const inspected = new Set<string>();
  const check = (graph: WorkflowDefinitionV2, ancestors: Set<string>) => {
    const identity = workflowRevision(graph.workflowId, graph.revision);
    if (ancestors.has(identity) || ancestors.size > 8) throw new Error("子流程引用形成循环或超过八层。");
    if (inspected.has(identity)) return;
    const ids = new Set(graph.nodes.map(node => node.id));
    if (!ids.has(graph.entryNodeId) || ids.size !== graph.nodes.length) throw new Error("工作流入口或节点标识无效。");
    if (graph.transitions.some(edge => !ids.has(edge.from) || !ids.has(edge.to))) throw new Error("工作流包含无效连线。");
    const path = new Set([...ancestors, identity]);
    for (const node of graph.nodes) {
      if (!supported.has(node.type)) throw new Error(`「${node.label}」尚未支持本机运行。`);
      const settings = nodeAuthoring(node);
      if ((settings.interrupt && node.type !== "core.confirm") || settings.command?.enabled || settings.errorHandler) {
        throw new Error(`「${node.label}」包含旧执行规则，请改用独立的确认或分支节点。`);
      }
      if (node.type === "core.confirm" && !settings.interrupt) throw new Error(`请先配置「${node.label}」的表单。`);
      if (node.type === "core.llm") {
        if (!configuration) throw new Error("请先在「设置」中配置本机 AI 模型。");
        if (node.config.agent) throw new Error(`请把「${node.label}」中的 Agent 拆分为模型和工具节点。`);
      }
      if (node.type === "core.transform" && !operations.has(String(node.config.operationRef))) throw new Error(`「${node.label}」的转换操作尚未支持本机运行。`);
      if (node.type === "core.function" && (node.config.language !== "javascript" || node.config.implementation !== "code" || typeof node.config.code !== "string")) {
        throw new Error(`「${node.label}」需要浏览器 JavaScript 脚本，请将系统命令或原生 Python 改为用户的 HTTP 工具。`);
      }
      if (node.type === "core.tool") {
        const tool = tools.get(String(node.config.toolRef));
        if (!tool || tool.contractDigest !== node.config.contractDigest) throw new Error(`请在「${node.label}」重新选择当前浏览器的工具连接。`);
      }
      if (toolRefs(node).some(ref => !tools.has(ref))) throw new Error(`「${node.label}」包含当前浏览器未配置的工具。`);
      if (node.type === "control.send") {
        const concurrency = node.config.concurrency ?? 1;
        if (!ids.has(String(node.config.target))) throw new Error(`请设置「${node.label}」的分发目标。`);
        if (typeof concurrency !== "number" || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 20) {
          throw new Error(`请将「${node.label}」的并发数量设为 1 到 20。`);
        }
      }
      if (node.type === "core.subgraph") {
        const target = targetGraph(node, definitions);
        if (!target) throw new Error(`「${node.label}」引用的固定版本未保存在当前浏览器。`);
        check(target, path);
      }
    }
    inspected.add(identity);
  };
  check(definition, new Set());
}

function makeFrame(graph: WorkflowDefinitionV2, input: JsonValue, environment: RecordValue, graphPath: string[] = []): BrowserFrame {
  if (size(input) > graph.policy.maxInputBytes || !ajv.validate(graph.inputSchema, input)) throw new Error(`「${graph.name}」的输入不符合工作流定义。`);
  const state = { ...graph.state.initial, ...bindings(graph.state.inputBindings, { input, state: graph.state.initial, environment }) };
  return { workflow: workflowRevision(graph.workflowId, graph.revision), input, state, tasks:[{ nodeId: graph.entryNodeId, groups:[] }], joins:{}, graphPath, ended:false };
}

function applyWrites(graph: WorkflowDefinitionV2, node: WorkflowNodeV2, state: RecordValue, output: RecordValue) {
  const updates = Object.entries(node.writes).map(([field, path]) => {
    const value = pointer(output, path);
    if (value === undefined) throw new Error(`「${node.label}」没有声明的输出 ${path}。`);
    const reducer = nodeAuthoring(node).overwrite?.includes(field) ? "replace" : graph.state.reducers[field]?.name ?? "replace";
    return [field, reduceField(reducer, state[field], value)] as const;
  });
  return { ...state, ...Object.fromEntries(updates) };
}

function route(graph: WorkflowDefinitionV2, node: WorkflowNodeV2, task: BrowserTask, outlets: string[], group?: string) {
  const groups = group ? [...task.groups, group] : task.groups;
  return graph.transitions.filter(edge => edge.from === node.id && outlets.includes(edge.outlet))
    .map(edge => ({ nodeId: edge.to, from: node.id, groups, item: task.item }));
}

export function validateBrowserAnswer(checkpoint:BrowserCheckpoint, answer:JsonValue) {
  const schema=checkpoint.waiting?.schema;
  if(!schema) throw new Error("此运行没有等待确认的节点。");
  const issue=interactionResponseIssue(schema,answer);
  if(issue || !ajv.validate(schema,answer)) throw new Error(issue || "请按表单要求填写后继续。");
}

function applyAnswer(node: WorkflowNodeV2, state: RecordValue, answer: JsonValue) {
  const interrupt = nodeAuthoring(node).interrupt!;
  const issue = interactionResponseIssue(interrupt.schema, answer);
  if (issue || !ajv.validate(interrupt.schema, answer)) throw new Error(issue || "请按表单要求填写后继续。");
  const next = { ...state };
  for (const [field, source] of Object.entries(interrupt.resumeWrites)) {
    const value = pointer(answer, source.startsWith("/") ? source : `/${source.replace(/~/g, "~0").replace(/\//g, "~1")}`);
    if (value !== undefined && !(interrupt.writeIfMissing?.includes(field) && next[field] != null && next[field] !== "")) next[field] = value;
  }
  return next;
}

function availableTools(node: WorkflowNodeV2, tools: Map<string, WorkflowTool>) {
  return toolRefs(node).map(ref => tools.get(ref)!);
}

function providerToolName(tool: WorkflowTool) {
  const name = tool.ref.slice(tool.ref.lastIndexOf(":") + 1).replace(/[^a-zA-Z0-9_-]/g,"_");
  return `edu_${tool.contractDigest.slice(0,12)}_${name}`.slice(0,64);
}

export async function executeBrowserWorkflow(definition: WorkflowDefinitionV2, input: JsonValue,
  configuration: BrowserModelConfiguration | undefined, signal: AbortSignal, onVisit?: (visit: BrowserWorkflowVisit) => void,
  environment: RecordValue = {}, options: BrowserExecutionOptions = {}) {
  checkBrowserWorkflow(definition, configuration, options);
  const policy = definition.policy;
  const previous = options.checkpoint;
  const remaining = Math.ceil(policy.timeoutMs - (previous?.computeMs ?? 0));
  if (remaining <= 0) throw new Error("工作流已达到执行时间上限。");
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(remaining)]);
  const known = new Map(Object.entries(options.definitions ?? {}));
  known.set(workflowRevision(definition.workflowId, definition.revision), definition);
  const parallelLimit = Math.min(8, ...Array.from(known.values()).flatMap(graph =>
    graph.nodes.filter(node => node.type === "control.send").map(node => Number(node.config.concurrency ?? 1))));
  const tools = new Map(options.tools?.map(tool => [tool.ref, tool]));
  const run = previous ?? { frames:[makeFrame(definition, input, environment)], visits:0, toolCalls:0, computeMs:0 };
  const started = performance.now();

  async function invoke(tool: WorkflowTool, fields: RecordValue, nodeSignal: AbortSignal) {
    if (++run.toolCalls > policy.maxToolCalls) throw new Error("工作流已达到工具调用上限。");
    if (!options.executeTool) throw new Error("缺少浏览器工具连接。");
    return options.executeTool({ ref: tool.ref, digest: tool.contractDigest, input: fields }, nodeSignal);
  }

  async function processNode(graph: WorkflowDefinitionV2, node: WorkflowNodeV2, resolved: RecordValue, state: RecordValue, context: Context) {
    const timeout = Math.min(graph.policy.nodeTimeoutMs, nodeAuthoring(node).timeoutMs ?? graph.policy.nodeTimeoutMs);
    const nodeSignal = AbortSignal.any([deadline, AbortSignal.timeout(timeout)]);
    let output: RecordValue = {};
    let outlets = ["next"];
    let tokens: number | undefined;
    if (node.type === "core.router") {
      const cases = Array.isArray(node.config.cases) ? [...node.config.cases].map(record) : [];
      const matching = cases.sort((a,b) => Number(a.priority ?? 0) - Number(b.priority ?? 0)).filter(entry => match(entry.predicate as Predicate, context)).map(entry => String(entry.id));
      if (node.config.mode === "all") {
        outlets = matching.length ? matching : [String(node.config.defaultOutlet ?? "default")];
        output = { outlet: outlets };
      } else {
        outlets = [matching[0] ?? String(node.config.defaultOutlet ?? "default")];
        output = { outlet: outlets[0] };
      }
    } else if (node.type === "core.transform") output = transform(node.config.operationRef, resolved);
    else if (node.type === "core.function") {
      const { runBrowserScript } = await import("./browserScript");
      output = await runBrowserScript(String(node.config.code), resolved, { state, environment }, nodeSignal);
    } else if (node.type === "core.progress") output = { message: String(node.config.message ?? ""), percent: Number(node.config.percent ?? 0) };
    else if (node.type === "core.memory") {
      if (!options.memory) throw new Error("本机工作流记忆尚未连接。");
      const operation = node.config.operation;
      if (operation !== "get" && operation !== "put" && operation !== "delete") throw new Error("记忆操作配置无效。");
      const key = String(resolved.key ?? node.config.key ?? "");
      if (!key) throw new Error("请填写长期记忆键名。");
      output = await options.memory({ workflowId: graph.workflowId, operation, scope: node.config.scope === "shared" ? "shared" : "workflow",
        collection: String(node.config.collection ?? "default"), key, ttlMinutes: Number(node.config.ttlMinutes ?? 1440), value: resolved.value });
    } else if (node.type === "core.tool") {
      output = await invoke(tools.get(String(node.config.toolRef))!, resolved, nodeSignal);
    } else if (node.type === "core.tool_dispatch") {
      const calls = resolved.toolCalls;
      if (!Array.isArray(calls)) throw new Error("工具调用批次需要模型发出的调用列表。");
      const allowed = availableTools(node, tools);
      const messages: JsonValue[] = [];
      for (const value of calls) {
        const call = record(value);
        const tool = allowed.find(item => providerToolName(item) === call.name || item.ref === call.name || item.name === call.name);
        if (!tool || typeof call.id !== "string") throw new Error("模型请求了未授权的工具。");
        const result = await invoke(tool, record(call.arguments ?? call.input), nodeSignal);
        messages.push({ id:crypto.randomUUID(),role:"tool",toolCallId:call.id,name:String(call.name),content:[{ type:"text",text:JSON.stringify(result.result) }] });
      }
      output = { toolMessages:messages };
    } else if (node.type === "core.llm" && configuration) {
      const prompt = record(node.config.prompt);
      const messages: ModelMessage[] = [
        ...modelHistory(resolved.history),
        ...(Array.isArray(prompt.messages) ? prompt.messages : []).map(record).map(message => ({
          role: message.role === "assistant" ? "assistant" as const : "user" as const,
          content: render(message.content, resolved),
        })),
      ];
      const maxOutputTokens = record(node.config.modelParameters).maxOutputTokens;
      const fields = record(node.config.structuredOutput).fields;
      const namedFields = Array.isArray(fields) ? fields.map(record).filter(field => typeof field.name === "string" && typeof field.type === "string") : [];
      const schema = { type: "object", properties: Object.fromEntries(namedFields.map(field => [String(field.name), { type: field.type }])),
        required: namedFields.map(field => String(field.name)), additionalProperties: false };
      const system = [render(prompt.system, resolved), namedFields.length ? "仅返回符合这个 JSON Schema 的对象：" + JSON.stringify(schema) : ""].filter(Boolean).join("\n");
      const declared = availableTools(node, tools).map(tool => ({ name:providerToolName(tool),description:tool.description??tool.name,schema:tool.inputSchema }));
      const result = await streamBrowserModel({ configuration, messages, system, tools:declared,
        maxOutputTokens: typeof maxOutputTokens==="number" ? maxOutputTokens : undefined, signal:nodeSignal });
      output = { text:result.text, toolCalls:result.toolCalls, messages:[{
        id:crypto.randomUUID(),role:"assistant",content:[{type:"text",text:result.text}],toolCalls:result.toolCalls,
      }] };
      if (namedFields.length && !result.toolCalls.length) {
        const plain = result.text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
        let structured: JsonValue;
        try { structured = JSON.parse(plain) as JsonValue; } catch { throw new Error("模型回复不符合节点的 JSON 输出定义。"); }
        if (!ajv.validate(schema, structured)) throw new Error("模型回复缺少节点声明的结构化字段。");
        output = { ...output, ...record(structured) };
      }
      tokens = result.totalTokens;
    }
    return { output,outlets,tokens };
  }

  if (previous?.waiting) {
    const frame = run.frames[run.frames.length-1]!;
    const graph = known.get(frame.workflow)!;
    const task = frame.tasks.shift()!;
    const node = graph.nodes.find(item => item.id === task.nodeId)!;
    if (options.answer === undefined) throw new Error("请提交确认表单后继续。");
    frame.state = applyAnswer(node, frame.state, options.answer);
    if (size(frame.state)>graph.policy.maxStateBytes || !ajv.validate(graph.state.schema,frame.state)) throw new Error("确认写入的数据不符合流程状态定义。");
    frame.tasks.unshift(...route(graph,node,task,["next"]));
    onVisit?.({nodeId:node.id,input:record(options.answer),output:{},graphPath:frame.graphPath});
    run.waiting = undefined;
  }

  async function step() {
    deadline.throwIfAborted();
    const frame = run.frames[run.frames.length-1];
    if (!frame) return {};
    const graph = known.get(frame.workflow)!;
    const state = { ...frame.state };
    const byId = new Map(graph.nodes.map(node => [node.id,node]));
    if (!frame.tasks.length) {
      if (!frame.ended) throw new Error(`「${graph.name}」没有可以继续的节点，请检查连线和汇合条件。`);
      const output = bindings(graph.outputBindings,{input:frame.input,state,environment});
      if (!ajv.validate(graph.outputSchema,output)) throw new Error("运行输出不符合工作流定义。");
      if (!frame.parent) { run.output=output; return {}; }
      run.frames.pop();
      const next = run.frames[run.frames.length-1]!;
      const parentGraph = known.get(next.workflow)!;
      const parent = parentGraph.nodes.find(node=>node.id===frame.parent!.task.nodeId)!;
      next.state = applyWrites(parentGraph,parent,next.state,output);
      if (size(next.state)>parentGraph.policy.maxStateBytes || !ajv.validate(parentGraph.state.schema,next.state)) throw new Error("子流程输出不符合父流程状态定义。");
      next.tasks.unshift(...route(parentGraph,parent,frame.parent.task,["next"]));
      onVisit?.({nodeId:parent.id,input:frame.parent.inputs,output,graphPath:next.graphPath});
      return {};
    }
    // Control nodes change the ready queue. A batch of processing nodes reads
    // the same superstep state and its reducers commit in stable queue order.
    const control = new Set(["core.subgraph","core.confirm","control.fork","control.join","control.send","core.end"]);
    const first = frame.tasks[0];
    const firstNode = byId.get(first.nodeId)!;
    const controlStep = control.has(firstNode.type);
    const nextControl = controlStep ? 1 : frame.tasks.findIndex(task => control.has(byId.get(task.nodeId)!.type));
    const count = Math.min(nextControl<0 ? frame.tasks.length : nextControl, parallelLimit);
    run.visits += count;
    if (run.visits > policy.maxNodeExecutions) throw new Error("工作流已达运行步数上限。");
    if (firstNode.type === "core.confirm") {
      const form = nodeAuthoring(firstNode).interrupt!;
      run.waiting = {id:crypto.randomUUID(),nodeId:firstNode.id,title:form.title,schema:form.schema,graphPath:frame.graphPath};
      return {};
    }
    const ready = frame.tasks.splice(0,count);
    const results = await Promise.all(ready.map(async task => {
      const node = byId.get(task.nodeId)!;
      const context = {input:frame.input,state:{ ...state, ...task.item },environment};
      const resolved = bindings(node.inputs,context);
      const outcome = control.has(node.type) ? {output:{},outlets:["next"],tokens:undefined} : await processNode(graph,node,resolved,state,context);
      return {task,node,context,resolved,...outcome};
    }));
    const following: BrowserTask[] = [];
    for (const {task,node,context,resolved,output,outlets,tokens} of results) {
      if (node.type === "core.subgraph") {
        const target = targetGraph(node,options.definitions!)!;
        run.frames.push({ ...makeFrame(target,resolved,environment,[...frame.graphPath,node.id]), parent:{task,inputs:resolved} });
        break;
      }
      if (node.type === "core.end") frame.ended=true;
      else if (node.type === "control.fork") {
        following.push(...route(graph,node,task,nodeOutlets(node),crypto.randomUUID()));
      } else if (node.type === "control.join") {
        const group = task.groups[task.groups.length-1] ?? "root";
        const id = JSON.stringify([node.id,group]);
        const waitFor = Array.isArray(node.config.waitFor) && node.config.waitFor.length ? node.config.waitFor : graph.transitions.filter(edge=>edge.to===node.id).map(edge=>edge.from);
        const arrivals = frame.joins[id] ?? [];
        if (arrivals.includes("*")) continue;
        if (task.from && !arrivals.includes(task.from)) arrivals.push(task.from);
        if (node.config.strategy === "any" || waitFor.every(source=>arrivals.includes(String(source)))) {
          frame.joins[id]=["*"];
          following.push(...route(graph,node,{...task,groups:task.groups.slice(0,-1)},outlets));
        } else {
          frame.joins[id]=arrivals;
          continue;
        }
      } else if (node.type === "control.send") {
        const values = pointer(context.state,String(node.config.items ?? "/items"));
        if (!Array.isArray(values)) throw new Error("动态分发的数据必须是列表。");
        if (values.length > policy.maxNodeExecutions - run.visits) throw new Error("动态分发数量超过可运行步数。");
        const itemKey = String(node.config.itemKey ?? "item");
        const target = String(node.config.target);
        following.push(...values.map(value=>({nodeId:target,from:node.id,item:{...task.item,[itemKey]:value},groups:task.groups})));
        following.push(...route(graph,node,task,outlets));
      } else {
        frame.state = applyWrites(graph,node,frame.state,output);
        following.push(...route(graph,node,task,outlets,outlets.length>1?crypto.randomUUID():undefined));
      }
      if (size(frame.state)>graph.policy.maxStateBytes || !ajv.validate(graph.state.schema,frame.state)) throw new Error("节点输出使工作流状态超出定义的范围。");
      onVisit?.({nodeId:node.id,input:resolved,output,tokens,graphPath:frame.graphPath});
    }
    frame.tasks.push(...following);
    return {};
  }

  const channels=Annotation.Root({ started:Annotation<boolean>() });
  const conductor=new StateGraph(channels)
    .addNode("step",step)
    .addEdge(START,"step")
    .addConditionalEdges("step",()=>run.waiting || run.output!==undefined ? END : "step",["step",END]);
  await conductor.compile().invoke({started:true},{signal:deadline,recursionLimit:policy.maxNodeExecutions*3+20});
  run.computeMs+=(performance.now()-started);
  if(run.waiting) options.onWaiting?.(run);
  return {output:run.output ?? {},state:run.frames[0].state, ...(run.waiting ? {waiting:run.waiting}: {})};
}
