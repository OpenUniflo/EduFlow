import {fileSchema,obj} from "../../domain/v2/files";
import { replaceInterfaceSchema } from "../../domain/v2/graphInterfaceAuthoring";
import type { WorkflowDefinitionV2 } from "../../domain/v2/types";
import { GraphInputMappings, InterfaceSchema } from "./GraphInterfaceFields";
import { SchemaForm } from "./SchemaForm";

export function StartInputFields({ definition, onChange }: { definition: WorkflowDefinitionV2; onChange: (definition: WorkflowDefinitionV2) => void }) {
  const direct = definition.nodes.flatMap(node => Object.entries(node.inputs).flatMap(([name, binding]) => binding.source === "input" ? [{ node: node.label, name, pointer: binding.pointer }] : []));
  const init = Object.entries(definition.state.inputBindings).flatMap(([field, binding]) => binding.source === "input" ? [{ field, pointer: binding.pointer }] : []);
  const indirect = [...new Set(init.flatMap(({ field }) => definition.nodes.filter(node => Object.values(node.inputs).some(binding => binding.source === "state" && binding.pointer === `/${field}`)).map(node => node.label)))];
  const fields=obj(definition.inputSchema.properties);
  function addInput(file:boolean){
    const base=file?"file":"text";
    let key=base;
    for(let i=2;Object.prototype.hasOwnProperty.call(fields,key);i++)key=base+i;
    const schema={...(file?fileSchema():{type:"string"}),title:file?"上传文件":"输入文字"};
    onChange(replaceInterfaceSchema(definition,"input",{...definition.inputSchema,type:"object",properties:{...fields,[key]:schema}}));
  }
  return <section className="wf-config-section wf-start-input" aria-label="启动输入契约">
    <p className="wf-field-note">添加运行时要填写的内容或上传的文件。无需输入时留空。</p>
    <div className="wf-start-choices">
      <button type="button" onClick={()=>addInput(false)}>＋ 输入文字</button>
      <button type="button" onClick={()=>addInput(true)}>＋ 上传文件</button>
    </div>
    <InterfaceSchema label="启动输入" schema={definition.inputSchema} onChange={schema => onChange(replaceInterfaceSchema(definition, "input", schema))} />
    <details><summary>高级设置 · 初始化流程数据</summary>
      <GraphInputMappings definition={definition} onChange={onChange}/>
    </details>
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
