import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ApiError } from "./http.js";
import { validateWorkflowEditor, workflowCompiler, workflowObject, type WorkflowRow } from "./workflowV2Protocol.js";

const component = z.object({ id: z.string().min(1).max(200), revision: z.number().int().positive() }).strict();
const manifestSchema = z.object({ version: z.literal(1), components: z.array(component).min(1).max(32) }).strict();

export const packageBindingSchema = z.object({
  componentId: z.string().min(1).max(220).optional(),
  nodeId: z.string().min(1).max(200),
  graphPath: z.array(z.string().max(200)).max(8),
  field: z.enum(["providerRef", "toolRef", "allowedToolRefs", "functionRef"]),
  reference: z.string().min(1).max(500),
  modelRef: z.string().max(200).optional(),
  contractDigest: z.string().max(200).optional(),
  version: z.number().int().positive().optional(),
}).strict();
export type PackageBinding = z.infer<typeof packageBindingSchema>;
type Component = { key: string; id: string; revision: number; definition: WorkflowRow; editor: WorkflowRow };
type TemplatePackage = { root: Component; children: Component[] };
export type PackageRequirement = {
  componentId?: string;
  componentName: string;
  nodeId: string;
  field: PackageBinding["field"];
  label: string;
  reference: string;
  version?: number;
  modelRef?: string;
  contractDigest?: string;
};

const keyFor = (id: string, revision: number) => JSON.stringify([id, revision]);
const bindingKey = (entry: Pick<PackageBinding, "componentId" | "nodeId" | "field">) =>
  JSON.stringify([entry.componentId ?? "", entry.nodeId, entry.field]);
const invalid = (message: string, details?: WorkflowRow) => new ApiError(409, "INVALID_TEMPLATE_PACKAGE", message, details);

function definitionNodes(definition: WorkflowRow) {
  if (!Array.isArray(definition.nodes)) throw invalid("模板工作流缺少节点。");
  return definition.nodes.map(workflowObject);
}
function referencedComponent(node: WorkflowRow) {
  if (node.type !== "core.subgraph") return undefined;
  const config = workflowObject(node.config);
  if ("graph" in config) throw invalid("模板子流程必须是独立工作流。", { nodeId: node.id });
  const ref = workflowObject(config.workflowRef ?? {});
  if (typeof ref.workflowId !== "string" || !Number.isSafeInteger(ref.revision)) {
    throw invalid("模板调用必须固定到子流程版本。", { nodeId: node.id });
  }
  return keyFor(ref.workflowId, Number(ref.revision));
}

export async function loadTemplatePackage(client: SupabaseClient, template: WorkflowRow): Promise<TemplatePackage | undefined> {
  if (!template.dependency_manifest) return undefined;
  const parsed = manifestSchema.safeParse(template.dependency_manifest);
  if (!parsed.success) throw invalid("模板的依赖清单格式无效。");
  const manifest = parsed.data.components;
  const { data, error } = await client.from("workflow_template_components")
    .select("component_id,revision,definition,editor_document")
    .eq("template_id", template.id).in("component_id", manifest.map(item => item.id));
  if (error) throw new ApiError(500, "WORKFLOW_STORAGE_ERROR", "无法读取模板子流程。");
  const rows = new Map((data ?? []).map(row => [keyFor(row.component_id, row.revision), row]));
  const components = new Map<string, Component>();
  for (const item of manifest) {
    const key = keyFor(item.id, item.revision);
    const row = rows.get(key);
    if (!row || components.has(key)) throw invalid("模板的依赖版本缺失或重复。", { componentId: item.id, revision: item.revision });
    components.set(key, { key, ...item, definition: workflowObject(row.definition), editor: workflowObject(row.editor_document) });
  }
  const definition = workflowObject(template.definition);
  const root = { key: "", id: String(template.id), revision: Number(definition.revision), definition, editor: workflowObject(template.editor_document ?? {}) };
  const ordered: Component[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  let walked = 0;
  function visit(part: Component, depth: number) {
    if (visiting.has(part.key) || depth > 8 || ++walked > 257) throw invalid("模板依赖包含循环或超过 8 层。", { componentId: part.id });

    visiting.add(part.key);
    for (const node of definitionNodes(part.definition)) {
      const key = referencedComponent(node);
      if (key === undefined) continue;
      const child = components.get(key);
      if (!child) throw invalid("调用节点缺少清单中的固定子流程版本。", { componentId: part.id, nodeId: node.id });
      visit(child, depth + 1);
    }
    visiting.delete(part.key);
    if (part.key && !visited.has(part.key)) ordered.push(part);
    visited.add(part.key);
  }
  visit(root, 0);
  if (ordered.length !== manifest.length) throw invalid("模板清单包含不可达的子流程。");
  return { root, children: ordered };
}

export function packageRequirements(template: TemplatePackage): PackageRequirement[] {
  return [template.root, ...template.children].flatMap(part => definitionNodes(part.definition).flatMap<PackageRequirement>(node => {
    const cfg = workflowObject(node.config);
    const common = { ...(part.key ? { componentId: part.key } : {}), componentName: String(part.definition.name), nodeId: String(node.id), label: String(node.label ?? node.id) };
    const allowedTools = (Array.isArray(cfg.allowedToolRefs) ? cfg.allowedToolRefs : [])
      .filter((ref): ref is string => typeof ref === "string" && ref.trim().length > 0)
      .map(reference => ({ ...common, field: "allowedToolRefs" as const, reference }));
    if (node.type === "core.llm") return [
      { ...common, field: "providerRef" as const, reference: String(cfg.providerRef ?? ""), modelRef: String(cfg.modelRef ?? "") },
      ...allowedTools,
    ];
    if (node.type === "core.tool") return [{ ...common, field: "toolRef" as const, reference: String(cfg.toolRef ?? ""), contractDigest: String(cfg.contractDigest ?? "") }];
    if (node.type === "core.tool_dispatch") {
      return allowedTools.length ? allowedTools : [{ ...common, field: "allowedToolRefs" as const, reference: "" }];
    }
    if (node.type === "core.function" && cfg.implementation === "registered") {
      return [{ ...common, field: "functionRef" as const, reference: String(cfg.functionRef ?? ""), version: Number(cfg.functionVersion) }];
    }
    return [];
  }));
}

export function packageVariables(template: TemplatePackage) {
  const variables: { key: string; componentName: string; nodeId: string; label: string }[] = [];
  for (const part of [template.root, ...template.children]) {
    for (const node of definitionNodes(part.definition)) {
      const keys = new Set<string>();
      function visit(value: unknown) {
        if (Array.isArray(value)) { value.forEach(visit); return; }
        if (!value || typeof value !== "object") return;
        const item = value as WorkflowRow;
        // Literal business data can itself look like a binding and has no authority.
        if (item.source === "literal") return;
        if (item.source === "environment" && typeof item.pointer === "string"
          && (item.onMissing as WorkflowRow | undefined)?.mode !== "default") {
          const key = item.pointer.split("/")[1]?.replace(/~1/g, "/").replace(/~0/g, "~");
          if (key) keys.add(key);
          return;
        }
        Object.values(item).forEach(visit);
      }
      visit(node.inputs);
      if (node.type === "core.router") visit(workflowObject(node.config).cases);
      for (const key of keys) variables.push({ key, componentName: String(part.definition.name), nodeId: String(node.id), label: String(node.label ?? node.id) });
    }
  }
  return variables;
}

function childId(owner: string, root: string, key: string) {
  const bytes = createHash("sha256").update(JSON.stringify(["eduflow-template-child", owner, root, key])).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export async function prepareTemplatePackage(template: TemplatePackage, options: {
  owner: string; workflowId: string; name?: string; environment: string; bindings: PackageBinding[];
}) {
  const { owner, workflowId, name, environment, bindings } = options;
  const requirements = packageRequirements(template);
  const required = new Map<string, PackageRequirement[]>();
  for (const requirement of requirements) {
    const key = bindingKey(requirement);
    required.set(key, [...(required.get(key) ?? []), requirement]);
  }
  const selected = new Map<string, PackageBinding[]>();
  for (const binding of bindings) {
    const key = bindingKey(binding);
    const previous = selected.get(key) ?? [];
    if (binding.graphPath.length || !required.has(key)
        || (previous.length && binding.field !== "allowedToolRefs")
        || previous.some(item => item.reference === binding.reference)) {
      throw new ApiError(400, "INVALID_BINDING", "模板连接绑定重复或位置无效。");
    }
    selected.set(key, [...previous, binding]);
  }
  const context = { ownerId: owner, environmentRef: environment };
  const [toolCatalog, functionCatalog] = await Promise.all([
    workflowCompiler<{ items?: WorkflowRow[]; environment?: { providers?: WorkflowRow[]; variables?: WorkflowRow } }>("/v1/catalog", context),
    workflowCompiler<{ functions?: WorkflowRow[] }>("/v1/extensions", context),
  ]);
  const resolved = new Map<string, PackageBinding[]>();
  const missing: PackageRequirement[] = [];
  for (const [key, entries] of required) {
    const field = entries[0].field;
    const requested = selected.get(key) ?? entries.map(entry => ({ ...entry, graphPath: [] }));
    if (requested.length !== entries.length) {
      missing.push(...entries);
      continue;
    }
    const allowed: PackageBinding[] = [];
    for (const request of requested) {
      if (!request.reference) continue;
      if (field === "providerRef") {
        const provider = (toolCatalog.environment?.providers ?? []).find(item => item.ref === request.reference);
        if (!provider || !Array.isArray(provider.modelRefs) || !provider.modelRefs.includes(request.modelRef)) continue;
      } else if (field === "functionRef") {
        const fn = (functionCatalog.functions ?? []).find(item => item.ref === request.reference && item.version === request.version && !item.disabled && item.purpose === "node");
        if (!fn) continue;
      } else {
        const tool = (toolCatalog.items ?? []).find(item => item.ref === request.reference && item.available !== false);
        const expected = entries[0].contractDigest;
        if (!tool || (expected && tool.contractDigest !== expected) || (request.contractDigest && tool.contractDigest !== request.contractDigest)) continue;
        allowed.push({ ...request, contractDigest: String(tool.contractDigest ?? "") });
        continue;
      }
      allowed.push(request);
    }
    if (allowed.length === requested.length && allowed.length) resolved.set(key, allowed);
    else missing.push(...entries);
  }
  const missingVariables = packageVariables(template).filter(item => !Object.prototype.hasOwnProperty.call(toolCatalog.environment?.variables ?? {}, item.key));
  if (missing.length || missingVariables.length) {
    throw new ApiError(409, "MISSING_CAPABILITY", "请先为模板流程补齐执行资源。", { requirements: missing, variables: missingVariables });
  }

  const ids = new Map(template.children.map(part => [part.key, childId(owner, workflowId, part.key)]));
  return await Promise.all([...template.children, template.root].map(async part => {
    const id = part.key ? ids.get(part.key)! : workflowId;
    const definition = { ...part.definition, workflowId: id, revision: 1, ...(!part.key && name ? { name } : {}), nodes: definitionNodes(part.definition).map(original => {
      const nodeId = String(original.id);
      const config = { ...workflowObject(original.config) };
      const key = referencedComponent(original);
      if (key) {
        config.workflowRef = { workflowId: ids.get(key), revision: 1 };
        config.environmentRef = environment;
      }
      for (const field of packageBindingSchema.shape.field.options) {
        const values = resolved.get(bindingKey({ componentId: part.key, nodeId, field }));
        if (!values) continue;
        const choice = values[0];
        if (field === "allowedToolRefs") config[field] = values.map(binding => binding.reference);
        else config[field] = choice.reference;
        if (field === "providerRef") config.modelRef = choice.modelRef;
        if (field === "toolRef") config.contractDigest = choice.contractDigest;
        if (field === "functionRef") config.functionVersion = choice.version;
      }
      return { ...original, config };
    }) };
    const editor = { ...(Object.keys(part.editor).length ? part.editor : {
      schemaVersion: 1, nodes: Object.fromEntries(definition.nodes.map((node, index) => [String((node as WorkflowRow).id), { x: 80 + 280 * (index % 5), y: 160 + 200 * Math.floor(index / 5) }])), edges: {},
    }), workflowId: id, definitionRevision: 1, editorRevision: 1 };
    validateWorkflowEditor(editor, definition);
    const validated = await workflowCompiler<{ definitionHash: string; structuralValidity: boolean; diagnostics: unknown[] }>("/v1/document", { definition, admission: "template-package" });
    if (!validated.structuralValidity) throw invalid("模板工作流结构无效。", { componentId: part.id, diagnostics: validated.diagnostics });
    return { definition, editor, hash: validated.definitionHash, ...(part.key ? { source: { id: part.id, revision: part.revision, definition: part.definition, editor: part.editor } } : {}) };
  }));
}
