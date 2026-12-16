import { useState } from "react";
import type { JsonSchema, JsonValue, LlmConfigV2, TransformOperations, WorkflowEnvironment, WorkflowNodeV2, WorkflowTool } from "../../domain/v2/types";
import { FieldPathSelect } from "./FieldPathSelect";
import { PromptEditor, type PromptEditorProps } from "./PromptEditor";
import { reconcileToolInputs, refreshToolContract, toolContractRefreshMessage } from "../../domain/v2/toolParams";
import { useExtensions } from "./FunctionExecutionFields";
import { CURRENT_TYPE_VERSIONS, isRetiredNode } from "../../domain/v2/nodeVersions";
import { userModelProviders } from "../../resources/providerModel";

function modelSelectValue(config: Record<string, JsonValue>): string {
  const provider = String(config.providerRef ?? "");
  const model = String(config.modelRef ?? "");
  return provider || model ? `${provider}\u0000${model}` : "";
}
function matchModelProvider(providers: WorkflowEnvironment["providers"], ref: string) {
  return providers.find(provider => provider.ref === ref);
}
export function ProcessingFields({ node, environment, tools, operations, onChange, onAddModel, promptFields, hideHeading = false, part = "all" }: { node: WorkflowNodeV2; environment?: WorkflowEnvironment; tools: WorkflowTool[]; operations?: TransformOperations; stateSchema?: JsonSchema; onChange: (updates: Partial<WorkflowNodeV2>) => void; onAddModel?: () => void; promptFields?: PromptEditorProps["fields"]; hideHeading?: boolean; part?: "resource" | "rules" | "all" }) {
  const config = node.config;
  const showResource = part !== "rules";
  const showRules = part !== "resource";
  const operationRef = String(config.operationRef ?? "");
  const update = (patch: Record<string, JsonValue>) => onChange({ config: { ...config, ...patch } });
  const refs = Array.isArray(config.allowedToolRefs) ? config.allowedToolRefs as string[] : [];
  const providerRef = node.type === "core.llm" ? String(config.providerRef ?? "") : "";
  const visibleProviders = userModelProviders(environment?.providers ?? []);
  const selectedProvider = visibleProviders.find(item => item.ref === providerRef);
  const toolRef = node.type === "core.tool" ? String(config.toolRef ?? "") : "";
  const selectedTool = tools.find(item => item.ref === toolRef);
  const { data: extensions } = useExtensions(environment?.environmentRef);
  const llmConfig = config as unknown as LlmConfigV2;
  const agent = config.agent && typeof config.agent === "object" && !Array.isArray(config.agent) ? config.agent : undefined;
  const system = llmConfig.prompt?.system ?? [];
  const agentSteps = Array.isArray(agent?.steps) ? agent.steps : [];
  const retired = isRetiredNode(node);
  const [toolRefresh, setToolRefresh] = useState<{ nodeId: string; digest: string; text: string } | null>(null);
  function upgradeCandidate(kind: "provider" | "tool") {
    const ref = kind === "provider" ? providerRef : toolRef;
    if (!ref.startsWith("p4:") || !extensions) return null;
    const current = extensions.connections.find(item => item.connectionKey === ref);
    if (!current) return null;
    const next = extensions.connections.filter(item => item.ref === current.ref && !item.disabled && item.version > current.version).sort((left, right) => right.version - left.version)[0];
    if (!next) return null;
    const models = Array.isArray(next.content.modelRefs) ? next.content.modelRefs.map(String) : [];
    const modelMissing = kind === "provider" && Boolean(config.modelRef) && !models.includes(String(config.modelRef));
    return { current, next, models, modelMissing };
  }
  function applyUpgrade(kind: "provider" | "tool", candidate: NonNullable<ReturnType<typeof upgradeCandidate>>) {
    if (kind === "provider") update({ providerRef: candidate.next.connectionKey, modelRef: candidate.modelMissing ? (candidate.models[0] ?? "") : String(config.modelRef ?? "") });
    else update({ toolRef: candidate.next.connectionKey, contractDigest: tools.find(tool => tool.connectionRef === candidate.current.ref && tool.version === candidate.next.version)?.contractDigest ?? "" });
  }
  return <section className="wf-config-section">{hideHeading ? null : <h3><span>2</span>处理</h3>}
    {node.type === "core.start" ? <p>图的开始标记；根据启动输入映射建立初始流程数据。</p> : node.type === "core.end" ? <p>结束当前分支；所有待执行任务结束后，整图才按输出绑定返回最终结果。</p> : null}
    {node.type === "core.llm" ? <>
      {showResource ? <><div className="wf-model-field" data-config-field="config/modelRef">
        <div className="wf-model-label">模型{!config.modelRef ? <span className="wf-required">＊必填</span> : null}{matchModelProvider(visibleProviders, String(config.providerRef ?? "")) ? <small>● {matchModelProvider(visibleProviders, String(config.providerRef ?? ""))?.name} 已连接</small> : null}</div>
        <div className="wf-model-select">
          <select aria-label="模型" aria-required="true" aria-invalid={!selectedProvider?.modelRefs.includes(String(config.modelRef ?? ""))} value={modelSelectValue(config)} onChange={event => {
            const [nextProvider, ...modelParts] = event.target.value.split("\u0000");
            update({ providerRef: nextProvider, modelRef: modelParts.join("\u0000") });
          }}>
            <option value="">选择供应商和模型</option>
            {config.providerRef && !selectedProvider ? <option value={String(config.providerRef)} disabled>原连接不可用，请重新选择</option> : null}
            {visibleProviders.filter(provider => provider.modelRefs.length > 0).map(provider =>
              <optgroup key={provider.ref} label={provider.name}>{[...new Set(provider.modelRefs)].map(model =>
                <option key={model} value={`${provider.ref}\u0000${model}`}>{model}</option>)}</optgroup>
            )}
          </select>
          {onAddModel ? <button type="button" className="wf-model-add" onClick={onAddModel}>＋ 添加模型</button> : null}
        </div>
      </div>
      {!selectedProvider ? <p className="wf-field-note">请在资源中心添加自己的模型供应商，然后为这个节点选择模型。</p> : null}
      {(() => { const candidate = upgradeCandidate("provider"); return candidate ? <div className="wf-upgrade-hint" role="status"><span>已有更新版本，本节点仍使用当前连接{candidate.modelMissing ? " · 新版本未包含当前模型" : ""}</span><button type="button" onClick={() => applyUpgrade("provider", candidate)}>使用新版本</button></div> : null; })()}
      </> : null}
      {showRules ? agent ? <>
        {system.length === 1 && system[0].type === "text" ? <label>Agent 指令<textarea value={system[0].text} onChange={event => update({ prompt: { ...llmConfig.prompt, system: [{ type: "text", text: event.target.value }] } as unknown as JsonValue })}/></label> : null}
        <details><summary>执行步骤 · {agentSteps.length}</summary><ol>{agentSteps.flatMap(step => {
          if (!step || typeof step !== "object" || Array.isArray(step)) return [];
          const item = step.kind === "tool" ? tools.find(tool => tool.ref === step.toolRef)?.name ?? "工具查询" : step.kind === "model" ? "模型判断" : step.kind === "memory" ? "长期记忆" : "数据整理与校验";
          return [<li key={String(step.id)}>{item}{step.when ? "（按需）" : ""}</li>];
        })}</ol></details>
      </> : retired ? <p role="alert">此节点是旧版本，请删除后重新添加。</p> : node.typeVersion >= (CURRENT_TYPE_VERSIONS["core.llm"] ?? 1) ? <>
        <PromptEditor key={node.id} prompt={llmConfig.prompt ?? { system: [], messages: [{ role: "user", content: [] }] }} inputs={node.inputs} fields={promptFields} onChange={prompt => update({ prompt: prompt as unknown as JsonValue })} onInsertField={(prompt, inputs) => onChange({ config: { ...config, prompt: prompt as unknown as JsonValue }, inputs })}/>
      </> : <p className="wf-field-note">旧版模型节点只保留定义；请删除后重新添加新版节点。</p> : null}
    </> : null}
    {showResource && node.type === "core.tool" ? <>
      {(() => { const candidate = upgradeCandidate("tool"); return candidate ? <div className="wf-upgrade-hint" role="status"><span>已有 v{candidate.next.version}，本节点使用 v{candidate.current.version}；升级会按新参数 Schema 保留同名参数</span><button type="button" onClick={() => { const nextTool = tools.find(tool => tool.connectionRef === candidate.current.ref && tool.version === candidate.next.version); const previousSchema = selectedTool?.inputSchema ?? { type: "object", properties: {} }; const nextSchema = nextTool?.inputSchema ?? previousSchema; const reconciled = reconcileToolInputs(previousSchema, nextSchema, node.inputs); onChange({ config: { ...node.config, toolRef: candidate.next.connectionKey, contractDigest: nextTool?.contractDigest ?? "" }, inputs: reconciled.inputs }); }}>升级</button></div> : null; })()}
      {selectedTool && selectedTool.available !== false && !retired && String(config.contractDigest ?? "") !== selectedTool.contractDigest
        ? <div className="wf-upgrade-hint" role="status">
          <span>工具定义已更新。刷新会按当前参数定义保留同名参数接线，并移除已不存在的参数。</span>
          <button type="button" onClick={() => {
            if (!selectedTool) return;
            const refreshed = refreshToolContract({ config, inputs: node.inputs, tool: selectedTool });
            setToolRefresh({ nodeId: node.id, digest: selectedTool.contractDigest, text: toolContractRefreshMessage(refreshed) });
            onChange({ config: refreshed.config, inputs: refreshed.inputs });
          }}>刷新工具配置</button>
        </div>
        : null}
      {toolRefresh && toolRefresh.nodeId === node.id && toolRefresh.digest === String(config.contractDigest ?? "") ? <p className="wf-field-note" role="status">{toolRefresh.text}</p> : null}
      <label data-config-field="config/toolRef">工具{!config.toolRef ? <span className="wf-required">＊必填</span> : null}<select aria-label="执行工具" aria-required="true" aria-invalid={!config.toolRef} value={String(config.toolRef ?? "")} onChange={e => { const tool = tools.find(t => t.ref === e.target.value); if (node.typeVersion >= 2) { const previousSchema = selectedTool?.inputSchema ?? { type: "object", properties: {} }; const nextSchema = tool?.inputSchema ?? { type: "object", properties: {} }; const reconciled = reconcileToolInputs(previousSchema, nextSchema, node.inputs); onChange({ config: { ...node.config, toolRef: tool?.ref ?? "", contractDigest: tool?.contractDigest ?? "" }, inputs: reconciled.inputs }); return; } onChange({ config: { ...node.config, toolRef: tool?.ref ?? "", contractDigest: tool?.contractDigest ?? "" }, inputs: { arguments: { source: "literal", value: {} } } }); }}><option value="">选择已注册工具</option>{tools.map(tool => <option key={tool.ref} value={tool.ref} disabled={tool.available === false}>{tool.name}{tool.origin === "user" && tool.group!==tool.name ? ` · ${tool.group ?? tool.connectionRef ?? "我的连接"}` : ""}{tool.available === false ? "（不可用）" : ""}</option>)}</select></label>{toolRef.startsWith("p4:") && !selectedTool ? <p role="alert">原工具连接不可用，请重新选择工具。</p> : null}<div>{selectedTool?.description ? <details><summary>查看工具说明</summary>{selectedTool.description}</details> : "选择已连接的工具，或添加新的服务。"}</div>
    </> : null}
    {showResource && node.type === "core.transform" ? <label data-config-field="config/operationRef">处理函数{!operationRef ? <span className="wf-required">＊必填</span> : null}
      <select aria-label="转换操作" aria-required="true" aria-invalid={!operationRef} value={operationRef} disabled={!operations} onChange={event => {
        const ref = event.target.value;
        const operation = operations?.[ref];
        if (!operation) return;
        const inputs = reconcileToolInputs(operations?.[operationRef]?.inputSchema ?? {}, operation.inputSchema, node.inputs).inputs;
        onChange({ config: { ...config, operationRef: ref, operationVersion: 1 }, inputs });
      }}>
        <option value="" disabled>选择处理函数</option>
        {operationRef && !operations?.[operationRef] ? <option value={operationRef} disabled>{operationRef}（{operations ? "契约不可用" : "正在读取契约"}）</option> : null}
        {Object.entries(operations ?? {}).map(([ref, operation]) => <option key={ref} value={ref}>{operation.label ?? ref}</option>)}
      </select>
    </label> : null}
    {showRules && ["core.llm", "core.tool_dispatch"].includes(node.type) ? <fieldset className="wf-connection-card" data-config-field="工具授权"><legend>{node.type === "core.llm" && !agent ? "可建议的工具" : "允许执行的工具"} · {refs.length}</legend><small>{node.type === "core.tool_dispatch" ? "收到非空调用列表时，至少授权其中会执行的工具。" : agent ? "Agent 只能执行步骤中已获得授权的工具。" : "这里仅提供候选工具。请在提示词中说明何时选用，实际执行需连接「工具调用批次」并单独授权。"}</small><ToolChoices tools={tools} selected={refs} locked={!!agent} executing={node.type==="core.tool_dispatch"} change={allowedToolRefs=>update({allowedToolRefs})}/></fieldset> : null}
  </section>;
}

/**
 * Model options that used to live in a nested collapsible. The unified panel exposes
 * them only inside its single final "高级" section.
 */
export function LlmAdvancedSettings({ node, onChange }: { node: WorkflowNodeV2; onChange: (updates: Partial<WorkflowNodeV2>) => void }) {
  if (node.type !== "core.llm" || node.typeVersion < (CURRENT_TYPE_VERSIONS["core.llm"] ?? 1)) return null;
  const config = node.config;
  const update = (patch: Record<string, JsonValue>) => onChange({ config: { ...config, ...patch } });
  const modelParameters = config.modelParameters as Record<string, JsonValue> | undefined;
  function changeOutputLimit(value: string) {
    const next = { ...modelParameters };
    if (value === "") delete next.maxOutputTokens;
    else {
      const limit = Number(value);
      if (!Number.isSafeInteger(limit) || limit < 1) return;
      next.maxOutputTokens = limit;
    }
    update({ modelParameters: next });
  }
  return <fieldset className="wf-node-form" disabled={false}>
    <div className="wf-model-parameters"><label>温度<input aria-label="模型温度" type="number" min="0" max="2" step="0.1" value={String(modelParameters?.temperature ?? "")} placeholder="模型默认" onChange={e => { const params = { ...(modelParameters ?? {}) }; if (e.target.value === "") delete params.temperature; else params.temperature = Number(e.target.value); update({ modelParameters: params }); }}/></label><label>top_p<input aria-label="模型 top_p" type="number" min="0" max="1" step="0.05" value={String(modelParameters?.top_p ?? "")} placeholder="模型默认" onChange={e => { const params = { ...(modelParameters ?? {}) }; if (e.target.value === "") delete params.top_p; else params.top_p = Number(e.target.value); update({ modelParameters: params }); }}/></label><label>思考模式<select aria-label="模型思考模式" value={String((modelParameters?.thinking as Record<string, JsonValue> | undefined)?.type ?? "")} onChange={e => { const params = { ...(modelParameters ?? {}) }; if (!e.target.value) delete params.thinking; else params.thinking = { type: e.target.value }; update({ modelParameters: params }); }}><option value="">模型默认</option><option value="enabled">开启</option><option value="disabled">关闭</option></select></label></div>
    <label data-config-field="config/modelParameters/maxOutputTokens">
      最大输出 token（可选）
      <input aria-label="最大输出 token" type="number" min="1" step="1"
        value={String(modelParameters?.maxOutputTokens ?? "")} placeholder="模型服务默认"
        onChange={event => changeOutputLimit(event.target.value)} />
      <small>留空时使用模型服务的默认上限。填写后，仅限制此节点的单次模型调用。</small>
    </label>
  </fieldset>;
}

export function LlmHistoryInput({ node, stateSchema, onChange }: { node: WorkflowNodeV2; stateSchema: JsonSchema; onChange: (updates: Partial<WorkflowNodeV2>) => void }) {
  if (node.config.agent || isRetiredNode(node)) return null;
  const history = node.inputs.history;
  return <div data-config-field="inputs/history"><FieldPathSelect label="对话历史（可选）" schema={stateSchema}
    value={history?.source === "state" ? history.pointer : ""} accept={schema => !schema.type || schema.type === "array"}
    onChange={pointer => {
      const inputs = { ...node.inputs };
      if (pointer) inputs.history = { source: "state", pointer, onMissing: { mode: "error" } };
      else delete inputs.history;
      onChange({ inputs });
    }}/></div>;
}

function ToolChoices({tools,selected,locked,executing,change}:{
  tools:WorkflowTool[]; selected:string[]; locked:boolean; executing:boolean; change:(refs:string[])=>void;
}){
  const [query,setQuery]=useState("");
  const groups=new Map<string,WorkflowTool[]>();
  for(const t of new Map(tools.map(t=>[t.ref,t])).values()){
    if(locked && !selected.includes(t.ref))continue;
    const kind=t.portable?.kind?.toUpperCase() ?? t.adapter ?? "工具";
    const source=t.group && !t.group.startsWith("browser:") ? t.group : "工具连接";
    const group=[kind,source,t.version ? "v"+t.version:""].filter(Boolean).join(" · ");
    if(![group,t.name,t.description,t.ref].join(" ").toLowerCase().includes(query.toLowerCase().trim()))continue;
    groups.set(group,[...groups.get(group)??[],t]);
  }
  const unavailable = new Map<string, string[]>();
  for (const ref of new Set(selected)) {
    const tool = tools.find(t => t.ref === ref);
    if (tool && tool.available !== false) continue;
    const group = tool?.group && !tool.group.startsWith("browser:") ? tool.group : "缺少工具连接";
    unavailable.set(group, [...unavailable.get(group) ?? [], ref]);
  }
  return <div className="wf-tool-choices">
    {[...unavailable].map(([name, refs]) => <div role="alert" key={name}>
      <strong>{name}</strong> · {refs.map(ref => tools.find(t => t.ref === ref)?.name ?? "未匹配的工具").join("、")}
      <p>当前浏览器无法使用，请在工作流顶部选择「立即配置」或到资源中心重新连接。</p>
      <details><summary>诊断信息</summary>{refs.map(ref => <div key={ref}>{ref}</div>)}</details>
    </div>)}
    <input type="search" aria-label="搜索工具" placeholder="搜索工具或连接" value={query} onChange={e=>setQuery(e.target.value)}/>
    {Array.from(groups,([name,items])=><details key={name} open={!!query || groups.size<=4 || items.some(t=>selected.includes(t.ref))}>
      <summary>{name} · {items.filter(t=>selected.includes(t.ref)).length}/{items.length}</summary>
      {items.map(t=>{
        const disabled=t.available===false || (executing && t.declaredDestructive);
        const checked=selected.includes(t.ref);
        return <label className="wf-v2-checkbox" key={t.ref}>
          <input type="checkbox" aria-label={t.name} checked={checked} disabled={locked || (!!disabled && !checked)}
            onChange={e=>change(e.target.checked?[...selected,t.ref]:selected.filter(r=>r!==t.ref))}/>
          <span title={t.ref}>{t.name}
            <small>{t.available===false?"不可用 · ":""}{t.declaredDestructive?"禁止动态执行":t.declaredReadOnly?"只读":"调用前确认"}</small>
            {t.description && <small>{t.description}</small>}
          </span>
        </label>;
      })}
    </details>)}
    {!groups.size && <small>没有匹配的工具</small>}
  </div>;
}
