import {createEditorV2} from "./factory";
import type { WorkflowDocumentV2, WorkflowTemplateDetail, WorkflowEnvironment, WorkflowTemplateBinding, WorkflowTemplateRequirement, WorkflowTool } from "./types";

export type TemplateFunction = { ref: string; name: string; version: number; purpose: string; disabled?: boolean };
export type Option = { value: string; label: string; binding: WorkflowTemplateBinding };
export const templateRequirementKey = (item: WorkflowTemplateRequirement) => JSON.stringify([item.componentId, item.nodeId, item.field, item.reference]);

export function templateResourceOptions(requirement: WorkflowTemplateRequirement, environment: WorkflowEnvironment | undefined, tools: WorkflowTool[], functions: TemplateFunction[]): Option[] {
  const { componentId, nodeId, field } = requirement;
  const target = { ...(componentId ? { componentId } : {}), nodeId, field, graphPath: [] };
  if (field === "providerRef") return (environment?.providers ?? []).flatMap(provider => provider.modelRefs.map(modelRef => ({
    value: JSON.stringify([provider.ref, modelRef]), label: `${provider.name} · ${modelRef}`, binding: { ...target, reference: provider.ref, modelRef },
  })));
  if (field === "functionRef") return functions.filter(fn => fn.purpose === "node" && !fn.disabled).map(fn => ({
    value: JSON.stringify([fn.ref, fn.version]), label: `${fn.name} · v${fn.version}`, binding: { ...target, reference: fn.ref, version: fn.version },
  }));
  return tools.filter(tool => tool.available !== false && (!requirement.contractDigest || requirement.contractDigest === tool.contractDigest)).map(tool => ({
    value: tool.ref, label: tool.name, binding: { ...target, reference: tool.ref, contractDigest: tool.contractDigest },
  }));
}
export function selectedTemplateOption(requirement: WorkflowTemplateRequirement, options: Option[], selection?: string) {
  if (selection !== undefined) return options.find(option => option.value === selection);
  return options.find(({ binding }) => binding.reference === requirement.reference
    && (!requirement.modelRef || binding.modelRef === requirement.modelRef)
    && (!requirement.version || binding.version === requirement.version));
}

/** A read-only projection of the authorized template, including its pinned children. */
export function templateDocuments(detail:WorkflowTemplateDetail){
  const manifest=detail.package;
  const components=detail.components??[];
  if((manifest?.componentCount??0)!==components.length)
    throw Error("模板子流程清单已变化，请重新加载。");
  function document(source:Pick<WorkflowTemplateDetail,"definition"|"editor">):WorkflowDocumentV2{
    const definition=structuredClone(source.definition);
    for(const node of definition.nodes)if(node.type==="core.subgraph")node.config.environmentRef="browser";
    const editor=source.editor?.nodes?structuredClone(source.editor):createEditorV2(definition);
    return {definition,editor:{...editor,workflowId:definition.workflowId,definitionRevision:definition.revision},resourceHints:[]};
  }
  const root=document(detail),children=components.map(document);
  return {root,children};
}
