import type { JsonValue, WorkflowConfiguration, WorkflowDefinitionV2, WorkflowEnvironment, WorkflowTool } from "../domain/v2/types";
import { workflowResourceReferences, type WorkflowResourceReference, type WorkflowResourceUsage } from "../domain/v2/resourceReferences";
import type { FunctionVersion } from "../editor/v2/FunctionExecutionFields";
import { apiDisplayUrl } from "./apiResourceModel";
import { isFixtureConnection, type CatalogConnection } from "./resourceModel";
import { providerDisplayName, providerModelRefs, providerModelSummary } from "./providerModel";
import type { FunctionDraft, ResourceEditorTarget } from "./ResourceEditor";

export type WorkflowResourceDisplay = {
  key: string;
  kind: "provider" | "api" | "mcp" | "function" | "variable";
  title: string;
  badge: string;
  meta: string;
  mono?: boolean;
  platform?: boolean;
  usage: string;
  usages: WorkflowResourceUsage[];
  section: "providers" | "apis" | "mcp" | "functions" | "variables";
  /** Stable machine identity shown in details, never in the primary title. */
  technicalId?: string;
  edit?: ResourceEditorTarget;
};

function usageLabel(reference: WorkflowResourceReference) {
  return [...new Set(reference.usages.map(usage => usage.label))].join("、");
}

function typeLabelOf(value: JsonValue | undefined): string {
  if (Array.isArray(value)) return "列表";
  if (typeof value === "number") return "数字";
  if (typeof value === "boolean") return "布尔";
  if (value && typeof value === "object") return "对象";
  return "文本";
}

/** Resolves the shared node reference scan against the current catalogs for display. */
export function resolveWorkflowResources(input: {
  definition: WorkflowDefinitionV2;
  connections?: readonly CatalogConnection[] | null;
  functions?: readonly FunctionVersion[] | null;
  tools?: readonly WorkflowTool[];
  environment?: WorkflowEnvironment;
  variableConfiguration?: WorkflowConfiguration | null;
  variableValues?: Record<string, string | number | boolean>;
}): WorkflowResourceDisplay[] {
  const connections = (input.connections ?? []).filter(connection => !isFixtureConnection(connection));
  const functions = (input.functions ?? []) as Array<FunctionVersion & { description?: string }>;
  const tools = input.tools ?? [];
  const variables = input.variableConfiguration?.variables ?? [];
  return workflowResourceReferences(input.definition).map((reference): WorkflowResourceDisplay => {
    const usage = { usage: usageLabel(reference), usages: reference.usages };
    if (reference.kind === "provider") {
      if (input.environment?.environmentRef === "browser") {
        const provider = input.environment.providers.find(item => item.ref === reference.ref);
        const bound = [...new Set(reference.usages.map(item => item.modelRef ?? ""))];
        const available = bound.filter(model => provider?.modelRefs.includes(model));
        const missing = bound.filter(model => !available.includes(model));
        return {
          key: reference.key, kind: "provider", title: provider?.name ?? "模型连接待配置", badge: "模型供应商",
          meta: [available.length ? "已连接 · " + available.join("、") : "", missing.length ? "待配置 · " + missing.map(model => model || "未选择模型").join("、") : ""].filter(Boolean).join(" / "),
          ...usage, section: "providers", technicalId: reference.ref,
        };
      }
      const connection = connections.find(item => item.connectionKey === reference.ref && !item.disabled);
      if (connection) {
        return {
          key: reference.key,
          kind: "provider",
          title: providerDisplayName(connection),
          badge: "模型供应商",
          meta: providerModelSummary(providerModelRefs(connection)),
          ...usage,
          section: "providers",
          edit: { kind: "provider", mode: "edit", ref: connection.ref },
        };
      }
      return {
        key: reference.key,
        kind: "provider",
        title: "模型连接待配置",
        badge: "模型供应商",
        meta: "请在资源中心配置自己的模型，并在节点中重新选择。",
        ...usage,
        section: "providers",
        technicalId: reference.ref,
      };
    }
    if (reference.kind === "api") {
      const connection = connections.find(item => item.connectionKey === reference.ref) ?? connections.find(item => item.ref === reference.ref);
      if (connection) {
        return {
          key: reference.key,
          kind: "api",
          title: String(connection.content.name ?? connection.ref),
          badge: "API",
          meta: apiDisplayUrl(connection.content),
          mono: true,
          ...usage,
          section: "apis",
          technicalId: connection.connectionKey,
          edit: { kind: "api", mode: "edit", ref: connection.ref },
        };
      }
      const tool = tools.find(item => item.ref === reference.ref);
      if (tool) {
        const mcp = tool.adapter === "mcp" || (!tool.adapter && Boolean(tool.connectorRef));
        const connection = mcp
          ? connections.find(item => item.connectionKey === tool.connectorRef)
            ?? connections.find(item => item.ref === tool.connectionRef)
          : undefined;
        const declaration = tool.declaredReadOnly ? "服务声明只读" : tool.declaredDestructive ? "服务声明可能写入" : "服务未声明副作用";
        if (mcp) {
          return {
            key: reference.key,
            kind: "mcp",
            title: tool.name || "未命名 MCP 工具",
            badge: "MCP 工具",
            meta: `${connection ? String(connection.content.serverTitle ?? connection.content.name ?? connection.ref) : "MCP 连接"} · ${declaration}`,
            ...usage,
            section: "mcp",
            platform: false,
            technicalId: tool.ref,
          };
        }
        return {
          key: reference.key,
          kind: "api",
          title: tool.name || "未命名 API 工具",
          badge: "API",
          meta: tool.ref.startsWith("browser:") ? "API 连接 · 版本 " + tool.version : (tool.origin ?? "environment") === "user" ? "我创建的 API 工具" : "平台提供 · 只读或计算",
          mono: true,
          ...usage,
          section: "apis",
          platform: (tool.origin ?? "environment") !== "user",
          technicalId: tool.ref,
          ...(tool.apiCopy ? { edit: { kind: "api", mode: "create", platformTool: tool } as const } : {}),
        };
      }
      const pending=reference.ref.startsWith("eflow:pending:tool:");
      const mcp=pending&&reference.ref.split(":").includes("mcp");
      return {
        key: reference.key,
        kind: mcp?"mcp":"api",
        title: pending?(mcp?"MCP 工具待连接":"外部工具待连接"):"未找到的 API 工具",
        badge: mcp?"MCP":pending?"工具":"API",
        meta: pending?"在「配置我的资源」中连接":"资源引用暂不可用",
        mono: true,
        ...usage,
        section: mcp?"mcp":"apis",
        technicalId: reference.ref,
      };
    }
    if (reference.kind === "function") {
      if (reference.inline) {
        const language = String(reference.inline.config.language ?? "python");
        const config = reference.inline.config;
        return {
          key: reference.key,
          kind: "function",
          title: reference.inline.label,
          badge: "函数",
          meta: `${language === "javascript" ? "JavaScript" : "Python"} · 本流程代码`,
          ...usage,
          section: "functions",
          edit: {
            kind: "function",
            mode: "create",
            name: reference.inline.label,
            initial: {
              name: reference.inline.label,
              language: language === "javascript" ? "javascript" : "python",
              description: String(config.description ?? ""),
              code: String(config.code ?? ""),
              inputSchema: (config.inputSchema as FunctionDraft["inputSchema"]) ?? { type: "object", properties: {} },
              outputSchema: (config.outputSchema as FunctionDraft["outputSchema"]) ?? { type: "object", properties: {} },
            },
          },
        };
      }
      const version = reference.usages.find(item => typeof item.functionVersion === "number")?.functionVersion;
      const fn = functions
        .filter(item => item.ref === reference.ref && (version === undefined || item.version === version))
        .sort((left, right) => right.version - left.version)[0]
        ?? functions.filter(item => item.ref === reference.ref).sort((left, right) => right.version - left.version)[0];
      return {
        key: reference.key,
        kind: "function",
        title: String(fn?.name ?? "未找到的函数"),
        badge: "函数",
        meta: fn ? `${String(fn.language ?? "python") === "javascript" ? "JavaScript" : "Python"} · 固定版本 v${fn.version}` : "函数引用暂不可用",
        ...usage,
        section: "functions",
        technicalId: reference.ref,
        edit: fn ? { kind: "function", mode: "edit", ref: fn.ref, version: fn.version } : { kind: "function", mode: "edit", ref: reference.ref, ...(version ? { version } : {}) },
      };
    }
    const variable = variables.find(item => item.key === reference.ref);
    const value = input.variableValues?.[reference.ref] ?? variable?.value;
    return {
      key: reference.key,
      kind: "variable",
      title: reference.ref,
      badge: "变量",
      meta: `${typeLabelOf(value as JsonValue)} · ${String(value ?? "未提供")}`.slice(0, 60),
      ...usage,
      section: "variables",
    };
  });
}
