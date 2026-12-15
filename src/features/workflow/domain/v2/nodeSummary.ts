import type { JsonSchema, JsonValue, WorkflowNodeV2 } from "./types";

/**
 * Canvas card summary (batch 2 design). The second line of a node card answers
 * "what is this node configured to do" without repeating the type badge:
 * model name, tool display name, `Python · 3 个输出`, or `按「字段」判断`.
 *
 * Pure and dependency-free so the canvas never has to import editor state.
 */

export type NodeCardSummaryContext = {
  /** Display name of the selected tool from the environment registry. */
  toolName?: string;
  operationLabel?: string;
  /** Selected model id, already resolved from the provider connection. */
  modelName?: string;
  /** Output field count for nodes whose outputs are derived by the editor. */
  outputCount?: number;
  /** Fixed Workflow reference target name (independent Workflow, not an embedded copy). */
  referenceName?: string;
  /** Exact fixed revision carried by the reference node. */
  referenceRevision?: number;
};

export type NodeCardSummary = { text: string; mono: boolean };

function objectValue(value: JsonValue | undefined): Record<string, JsonValue> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, JsonValue> : undefined;
}

/** Last path token of a JSON pointer, decoded for display. */
export function pointerFieldName(pointer: unknown): string | undefined {
  if (typeof pointer !== "string" || !pointer) return undefined;
  const token = pointer.split("/").filter(Boolean).pop();
  if (!token) return undefined;
  return token.replace(/~1/g, "/").replace(/~0/g, "~");
}

/** The State field a router case tests, read from its structured predicate. */
export function routerCaseField(predicate: JsonValue | undefined): string | undefined {
  const value = objectValue(predicate);
  if (!value) return undefined;
  const left = objectValue(value.left);
  const compare = objectValue(value.value);
  return pointerFieldName(value.pointer) ?? pointerFieldName(left?.pointer) ?? pointerFieldName(compare?.pointer);
}

/** First configured router case's field, used by the card summary. */
export function routerSummaryField(node: WorkflowNodeV2): string | undefined {
  const cases = Array.isArray(node.config.cases) ? node.config.cases : [];
  for (const item of cases) {
    const entry = objectValue(item);
    const field = routerCaseField(entry?.predicate);
    if (field) return field;
  }
  return undefined;
}

/** Count of fields a function declares in its output Schema (1 when unspecified). */
export function functionOutputCount(node: WorkflowNodeV2): number {
  const schema = objectValue(node.config.outputSchema) as JsonSchema | undefined;
  const properties = objectValue(schema?.properties as JsonValue | undefined);
  return properties ? Object.keys(properties).length : 1;
}

function languageLabel(value: JsonValue | undefined): string {
  return String(value ?? "python") === "javascript" ? "JavaScript" : "Python";
}

/**
 * Card summary for the canvas. Never returns raw internal identity (`p4:`,
 * `core.*`, UUIDs); unresolved configuration reads as an actionable choice.
 */
export function nodeCardSummary(node: WorkflowNodeV2, context: NodeCardSummaryContext = {}): NodeCardSummary {
  switch (node.type) {
    case "core.start":
      return { text: "启动入口", mono: false };
    case "core.end":
      return { text: "流程结束", mono: false };
    case "core.llm": {
      const model = context.modelName ?? String(node.config.modelRef ?? "");
      const visible = model && !model.startsWith("p4:") ? model : "";
      if (node.config.agent) return { text: visible ? `Agent · ${visible}` : "Agent · 选择模型", mono: false };
      return { text: visible || "选择模型", mono: true };
    }
    case "core.tool":
    case "core.tool_dispatch": {
      const tool = context.toolName?.trim() ?? "";
      const configured = String(node.config.toolRef ?? "").trim();
      if (configured.startsWith("eflow:pending:")) return {text:"待连接工具",mono:false};
      if (tool) return { text: tool, mono: false };
      if (node.type === "core.tool_dispatch") return { text: "执行模型的工具请求", mono: false };
      // A saved tool ref must never look unconfigured while the registry loads.
      return { text: configured ? "工具已配置" : "选择工具", mono: false };
    }
    case "core.router": {
      const field = routerSummaryField(node);
      return { text: field ? `按「${field}」判断` : "按条件判断", mono: false };
    }
    case "core.function": {
      if (node.config.implementation === "registered") {
        const version = node.config.functionVersion;
        return { text: typeof version === "number" ? `注册函数 · 版本 ${version}` : "选择注册函数", mono: false };
      }
      return { text: `${languageLabel(node.config.language)} · ${context.outputCount ?? functionOutputCount(node)} 个输出`, mono: false };
    }
    case "core.subgraph": {
      if (node.config.graph === undefined && objectValue(node.config.workflowRef)) {
        const name = context.referenceName?.trim();
        const revision = context.referenceRevision ?? Number(objectValue(node.config.workflowRef)?.revision ?? 0);
        return { text: `${name ? `调用 ${name}` : "调用工作流"}${revision ? ` · 版本 ${revision}` : ""}`, mono: false };
      }
      const graph = objectValue(node.config.graph);
      const count = Array.isArray(graph?.nodes) ? graph.nodes.length : 0;
      return { text: count ? `子图 · ${count} 个节点` : "子图", mono: false };
    }
    case "core.confirm":
      return { text: "等待用户回应", mono: false };
    case "core.transform": {
      const operation = String(node.config.operationRef ?? "");
      if (operation === "core.identity" && objectValue(objectValue(node.config.authoring)?.interrupt)) {
        return { text: "等待用户回应", mono: false };
      }
      return { text: context.operationLabel || operation || "数据处理", mono: false };
    }
    case "core.memory": {
      const operation = node.config.operation;
      const action = operation === "put" ? "保存" : operation === "delete" ? "删除" : "读取";
      return { text: `${action}长期记忆`, mono: false };
    }
    case "core.progress":
      return { text: "记录处理阶段", mono: false };
    case "control.fork":
      return { text: "并行执行", mono: false };
    case "control.join":
      return { text: "等待汇合", mono: false };
    case "control.send":
      return { text: "逐项派发", mono: false };
    default:
      return { text: "未配置", mono: false };
  }
}
