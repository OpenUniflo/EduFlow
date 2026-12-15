import { FunctionExecutionFields } from "./FunctionExecutionFields";
import { NodePolicyFields } from "./NodePolicyFields";
import { FieldPathSelect, fieldPaths, objectSchema } from "./FieldPathSelect";
import { BindingSelect } from "./BindingSelect";
import type { JsonSchema, JsonValue, WorkflowDefinitionV2, WorkflowNodeV2 } from "../../domain/v2/types";
import { nodeAuthoring, type NodeAuthoring } from "../../domain/v2/authoring";


type ConfigProps = { node: WorkflowNodeV2; graph: WorkflowDefinitionV2; onChange: (patch: Partial<WorkflowNodeV2>) => void };

export function AuthoringProcessing({ node, graph, onChange, environmentRef, onEditFunction, onCreateSendItem, onRenameForkOutlet, part = "rules" }: ConfigProps & {
  environmentRef?: string;
  onEditFunction?: (ref: string, version: number) => void;
  onRenameForkOutlet?: (outlet: string, name: string) => boolean;
  onCreateSendItem?: (field: string, type: import("../../domain/v2/stateAuthoring").StateFieldType) => void;
  part?: "reads" | "rules" | "outlets" | "resource";
}) {
  const config = node.config;
  const update = (patch: Record<string, JsonValue>) => onChange({ config: { ...config, ...patch } });
  const state = graph.state.schema;
  switch (node.type) {
    case "core.progress":
      return <div className="wf-config-section">
        <label>进度说明 <span className="wf-required">＊必填</span><input required maxLength={500}
          value={String(config.message ?? "")} onChange={event => update({ message: event.target.value })}/></label>
        <label>进度百分比<input type="number" min={0} max={100}
          value={Number(config.percent ?? 0)} onChange={event => update({ percent: Number(event.target.value) })}/></label>
      </div>;
    case "core.memory":
      return part === "reads" ? <div className="wf-config-section">
        <label>记忆范围<select value={String(config.scope)} onChange={event => update({ scope: event.target.value })}>
          <option value="workflow">此工作流私有</option><option value="shared">当前账号与环境共享</option>
        </select></label>
        <label>记忆集合 <span className="wf-required">＊必填</span><input required
          value={String(config.collection ?? "")} onChange={event => update({ collection: event.target.value })}/></label>
        <label>默认记忆键 <span className="wf-required">＊必填</span><input required
          value={String(config.key ?? "value")} onChange={event => update({ key: event.target.value })}/></label>
      </div> : <div className="wf-config-section">
        <label>记忆操作<select value={String(config.operation)} onChange={event => update({ operation: event.target.value })}>
          <option value="get">读取</option><option value="put">保存</option><option value="delete">删除</option>
        </select></label>
        {config.operation === "put" ? <label>保留分钟<input type="number" min={1} max={10080} value={Number(config.ttlMinutes ?? 1440)}
          onChange={event => update({ ttlMinutes: Number(event.target.value) })}/></label> : null}
      </div>;
    case "core.function":
      return <FunctionExecutionFields node={node} environmentRef={environmentRef} onChange={onChange} onEditFunction={onEditFunction} part={part === "resource" ? "resource" : "rules"}/>;
    case "core.subgraph":
      return <p>此节点包含历史内嵌定义。当前配置使用独立工作流的固定版本。</p>;
    case "control.fork": {
      const branches = Array.isArray(config.branches) ? config.branches.map(String) : [];
      return <div className="wf-config-section">
        {branches.map((branch, index) => <div className="wf-inline-add" key={branch}>
          <label>分支 {index + 1} 名称<input defaultValue={/^branch_\d+$/.test(branch) ? "" : branch}
            placeholder={`分支 ${index + 1}`} maxLength={80} onBlur={event => {
              const name = event.target.value.trim();
              if (name && name !== branch && !onRenameForkOutlet?.(branch, name)) event.target.value = /^branch_\d+$/.test(branch) ? "" : branch;
            }}/></label><button type="button" disabled={branches.length === 1}
            onClick={() => update({ branches: branches.filter(value => value !== branch) })}>删除分支 {index + 1}</button>
        </div>)}
        <button type="button" onClick={() => {
          const next = Math.max(0, ...branches.map(value => Number(value.split("_").pop()) || 0)) + 1;
          update({ branches: [...branches, `branch_${next}`] });
        }}>添加分支出口</button>
      </div>;
    }
    case "control.join": {
      const incoming = new Set(graph.transitions.filter(edge => edge.to === node.id).map(edge => edge.from));
      const labels = graph.nodes.filter(peer => incoming.has(peer.id)).map(peer => peer.label);
      const saved = Array.isArray(config.waitFor) ? config.waitFor : [];
      const unsynced = saved.length !== incoming.size || saved.some(item => !incoming.has(String(item)));
      return part === "reads" ? (labels.length ? <>
        <ul className="wf-data-list">{labels.map((label, index) => <li key={index}>{label}</li>)}</ul>
        {unsynced ? <button type="button" onClick={() => update({ waitFor: [...incoming] })}>将旧配置同步到现有连线</button> : null}
      </> : <p role="alert">请先将需要等待的分支连接到这个节点。</p>) : <label>等待策略
        <select aria-label="汇合等待策略" value={String(config.strategy ?? "all")}
          onChange={event => update({ strategy: event.target.value, waitFor: [...incoming] })}>
          <option value="all">全部前驱完成</option><option value="any">任一前驱完成（按就绪批次）</option>
        </select>
        {config.strategy === "any" ? <small>后续就绪批次可能再次触发此节点。</small> : null}
      </label>;
    }
    case "control.send": {
      const pointer = String(config.items ?? "");
      const itemKey = String(config.itemKey ?? "");
      const list = fieldPaths(state).find(field => field.pointer === pointer);
      const itemSchema = objectSchema(list?.schema.items);
      return part === "reads" ? <FieldPathSelect label="列表来源" schema={state} value={pointer} required
        accept={schema => !schema.type || schema.type === "array"} onChange={items => update({ items })}/>

        : <div className="wf-config-section">
          <span>每项写入的流程字段 <span className="wf-required">＊必填</span></span>
          <BindingSelect mode="state" ariaLabel="每项写入的流程字段" startInputSchema={{}} stateSchema={state} valueSchema={itemSchema}
            value={itemKey ? { source: "state", pointer: "/" + itemKey.replace(/~/g, "~0").replace(/\//g, "~1"), onMissing: { mode: "error" } } : undefined}
            onSelect={binding => { if (binding.source === "state") update({ itemKey: binding.pointer.slice(1).replace(/~1/g, "/").replace(/~0/g, "~") }); }}
            onCreateStateField={onCreateSendItem}/>
          {!Object.prototype.hasOwnProperty.call(state.properties ?? {}, itemKey) ? <small role="alert">请选择或新建一个接收单项的字段。</small> : null}
          <label>并发上限<input type="number" min={1} max={20} value={Number(config.concurrency ?? 3)}
            onChange={event => update({ concurrency: Math.max(1, Math.min(20, Number(event.target.value))) })}/></label>
        </div>;
    }
    default:
      return null;
  }
}

export function NodeRuntimeFields({ node, graph, onChange, part = "advanced" }: ConfigProps & { part?: "advanced" | "outlets" }) {
  const settings = nodeAuthoring(node);
  const update = (patch: Partial<NodeAuthoring>) => {
    const config = { ...node.config };
    const next = Object.fromEntries(Object.entries({ ...settings, ...patch }).filter(([, value]) => value !== undefined));
    if (Object.keys(next).length) config.authoring = next as JsonValue;
    else delete config.authoring;
    onChange({ config });
  };
  if (["core.start", "core.end", "core.router", "core.confirm", "core.progress", "core.memory"].includes(node.type) || node.type.startsWith("control.")) return null;
  const processing = ["core.llm", "core.tool", "core.tool_dispatch", "core.transform", "core.function"].includes(node.type);
  if (part === "outlets") return processing ? <fieldset className="wf-connection-card" data-config-field="config/authoring/failureOutlet">
    <legend>失败时</legend>
      {node.type === "core.tool" ? <label className="wf-v2-checkbox"><input type="checkbox" checked={Boolean(settings.collectStatus)} disabled={Boolean(settings.failureOutlet)} onChange={event => update({ collectStatus: event.target.checked || undefined })}/>只读工具暂不可用时写入状态并继续</label> : null}
      <label className="wf-v2-checkbox"><input type="checkbox" disabled={Boolean(settings.collectStatus)} checked={Boolean(settings.failureOutlet)} onChange={event => update({ failureOutlet: event.target.checked || undefined, failureCodeField: event.target.checked ? settings.failureCodeField : undefined })}/>启用失败出口</label>
      {settings.failureOutlet ? <>
        <p className="wf-field-note">从「执行失败」出口连接降级步骤。权限错误和结果不明的外部写入会停止运行。</p>
        <label>错误代码写入<select value={settings.failureCodeField ?? ""} onChange={event => update({ failureCodeField: event.target.value || undefined })}>
          <option value="">不写入</option>
          {Object.entries(graph.state.schema.properties ?? {}).filter(([key, schema]) => (schema as JsonSchema).type === "string" && !(key in node.writes)).map(([key]) => <option key={key}>{key}</option>)}
        </select></label>
      </> : null}
  </fieldset> : null;
  return <section className="wf-config-section">
    <h3>运行行为</h3>
    {settings.interrupt || settings.command || settings.errorHandler ? <p role="status">此修订含旧版执行设置。请用独立节点或失败连线迁移后再保存。</p> : null}
    <label className="wf-v2-checkbox"><input type="checkbox" checked={Boolean(settings.defer)} onChange={event => update({ defer: event.target.checked || undefined })}/>延迟执行</label>
    {processing ? <>
      <label className="wf-v2-checkbox"><input type="checkbox" checked={Boolean(settings.retry)} onChange={event => update({ retry: event.target.checked ? { maxAttempts: 3, intervalMs: 1000 } : undefined })}/>配置重试</label>
      {settings.retry ? <>
        <label>最大尝试次数<input type="number" min={1} max={10} value={settings.retry.maxAttempts} onChange={event => update({ retry: { ...settings.retry!, maxAttempts: Math.max(1, Math.min(10, Number(event.target.value))) } })}/></label>
        <label>重试间隔（毫秒）<input type="number" min={0} value={settings.retry.intervalMs} onChange={event => update({ retry: { ...settings.retry!, intervalMs: Math.max(0, Number(event.target.value)) } })}/></label>
      </> : null}
      <label className="wf-v2-checkbox"><input type="checkbox" checked={Boolean(settings.timeoutMs)} onChange={event => update({ timeoutMs: event.target.checked ? 30000 : undefined })}/>配置节点超时</label>
      {settings.timeoutMs ? <label>超时（毫秒）<input type="number" min={1} max={120000} value={settings.timeoutMs} onChange={event => update({ timeoutMs: Math.max(1, Math.min(120000, Number(event.target.value))) })}/></label> : null}
      <NodePolicyFields settings={settings} onChange={update} node={node}/>
    </> : null}
  </section>;
}
