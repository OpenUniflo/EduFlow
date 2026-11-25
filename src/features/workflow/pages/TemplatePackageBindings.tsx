import type { WorkflowEnvironment, WorkflowTemplateBinding, WorkflowTemplateRequirement, WorkflowTool } from "../domain/v2/types";

export type TemplateFunction = { ref: string; name: string; version: number; purpose: string; disabled?: boolean };
type Option = { value: string; label: string; binding: WorkflowTemplateBinding };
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

export function TemplatePackageBindings({ items, onSelect }: {
  items: { requirement: WorkflowTemplateRequirement; options: Option[]; selection?: Option }[];
  onSelect: (key: string, value: string) => void;
}) {
  if (!items.length) return null;
  const missing = items.filter(item => !item.selection);
  const matched = items.filter(item => selectedTemplateOption(item.requirement, item.options));
  const toConfigure = items.filter(item => !selectedTemplateOption(item.requirement, item.options));
  function field({ requirement, options, selection }: typeof items[number]) {
    const key = templateRequirementKey(requirement);
    const kind = requirement.field === "providerRef" ? "模型" : requirement.field === "functionRef" ? "函数" : "工具";
    const label = `${requirement.componentName} · ${requirement.label}（${kind}）`;
    return <label className="wf-template-resource-field" key={key}>
      <span><strong>{requirement.label}</strong><small>{requirement.componentName} · {kind}</small></span>
      <select aria-label={label} value={selection?.value ?? ""} onChange={event => onSelect(key, event.target.value)}>
        <option value="">选择{kind}</option>
        {options.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}
      </select>
      {options.length ? null : <small>当前环境没有匹配的{kind}。</small>}
    </label>;
  }
  return <section className="wf-template-resources" aria-label="绑定模板资源">
    <h3>模板资源 <small>{missing.length ? `${missing.length} 项待绑定` : `${items.length} 项已匹配`}</small></h3>
    {missing.length ? <p className="wf-field-note">选择当前账号的资源。缺少连接或函数时，可先到资源中心配置。</p> : null}
    {toConfigure.map(field)}
    {matched.length ? <details>
      <summary>查看或更换已匹配的资源（{matched.length} 项）</summary>
      {matched.map(field)}
    </details> : null}
  </section>;
}
