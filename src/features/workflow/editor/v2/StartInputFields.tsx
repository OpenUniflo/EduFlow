import { replaceInterfaceSchema } from "../../domain/v2/graphInterfaceAuthoring";
import type { WorkflowDefinitionV2 } from "../../domain/v2/types";
import { GraphInputMappings, InterfaceSchema } from "./GraphInterfaceFields";
import { SchemaForm } from "./SchemaForm";

export function StartInputFields({ definition, onChange }: { definition: WorkflowDefinitionV2; onChange: (definition: WorkflowDefinitionV2) => void }) {
  const direct = definition.nodes.flatMap(node => Object.entries(node.inputs).flatMap(([name, binding]) => binding.source === "input" ? [{ node: node.label, name, pointer: binding.pointer }] : []));
  const init = Object.entries(definition.state.inputBindings).flatMap(([field, binding]) => binding.source === "input" ? [{ field, pointer: binding.pointer }] : []);
  const indirect = [...new Set(init.flatMap(({ field }) => definition.nodes.filter(node => Object.values(node.inputs).some(binding => binding.source === "state" && binding.pointer === `/${field}`)).map(node => node.label)))];
  return <section className="wf-config-section wf-start-input">
    <h3>启动输入契约</h3>
    <p className="wf-field-note">声明调用方提供的字段。可将输入直接交给下游，也可用它初始化流程数据。</p>
    <InterfaceSchema label="启动输入" schema={definition.inputSchema} onChange={schema => onChange(replaceInterfaceSchema(definition, "input", schema))} />
    <GraphInputMappings definition={definition} onChange={onChange}/>
    <details><summary>预览启动表单</summary>
      <fieldset disabled><SchemaForm label="启动输入预览" prefix="start-input-preview" schema={definition.inputSchema}
        value={{}} onChange={() => undefined}/></fieldset>
    </details>
    <details><summary>哪些节点会读取这些输入</summary>
    {direct.length ? <ul className="wf-data-list wf-start-consumers">{direct.map((item, index) => <li key={`${item.node}-${item.name}-${index}`}>{item.node} · {item.name} ← {item.pointer}</li>)}</ul> : <p>暂无节点直接读取启动输入。</p>}
    {init.length ? <p className="wf-field-note">初始化：{init.map(item => `流程数据.${item.field} ← ${item.pointer}`).join("；")}</p> : <p className="wf-field-note">启动输入不会初始化流程数据；节点可以直接读取原始启动输入。</p>}
    {indirect.length ? <p className="wf-field-note">通过流程数据间接读取的节点：{indirect.join("、")}</p> : null}
    </details>
  </section>;
}
