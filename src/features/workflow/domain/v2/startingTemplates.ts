import { createEditorV2 } from "./factory";
import type { WorkflowDefinitionV2, WorkflowDocumentV2 } from "./types";

/**
 * Presentation helpers for server-provided starting templates. Product template
 * content lives in `workflow_templates` (purpose = 'starter'); this module only
 * applies a fetched definition to the current Workflow identity.
 */
export type StartingTemplateVisual = "assistant" | "search" | "triage" | "flow";

/** Applies a fetched starter definition to an existing Workflow identity. */
export function applyStartingTemplate(template: WorkflowDefinitionV2, base: WorkflowDefinitionV2): WorkflowDocumentV2 {
  const definition = structuredClone(template);
  definition.workflowId = base.workflowId;
  definition.revision = base.revision;
  definition.name = base.name;
  return { definition, editor: createEditorV2(definition) };
}

export function startingTemplateVisual(definition?: WorkflowDefinitionV2): StartingTemplateVisual {
  if (!definition) return "flow";
  if (definition.nodes.some(node => node.type === "core.router")) return "triage";
  if (definition.nodes.some(node => node.type === "core.tool")) return "search";
  if (definition.nodes.some(node => node.type === "core.llm")) return "assistant";
  return "flow";
}

/** A short, graph-derived chain label for chooser cards; not stored content. */
export function startingTemplateChain(definition?: WorkflowDefinitionV2): string {
  if (!definition) return "";
  const labels: Record<string, string> = { "core.llm": "模型", "core.tool": "工具", "core.router": "条件路由", "core.transform": "转换", "core.end": "结束" };
  const byId = new Map(definition.nodes.map(node => [node.id, node]));
  const transitions = new Map<string, WorkflowDefinitionV2["transitions"]>();
  for (const edge of definition.transitions) transitions.set(edge.from, [...(transitions.get(edge.from) ?? []), edge]);
  const chain: string[] = [];
  const seen = new Set<string>();
  let current = definition.entryNodeId;
  while (current && !seen.has(current)) {
    seen.add(current);
    const node = byId.get(current);
    if (!node) break;
    if (labels[node.type]) chain.push(labels[node.type]);
    if (node.type === "core.router") { chain.push("…"); break; }
    const next = transitions.get(current)?.find(edge => edge.outlet === "next" || edge.outlet === "default") ?? transitions.get(current)?.[0];
    if (!next) break;
    current = next.to;
  }
  return chain.join(" → ");
}
