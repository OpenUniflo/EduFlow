import {fileSchema} from "../../domain/v2/files";
import {FileOptions} from "./FileInput";
import { useState } from "react";
import { replaceInterfaceSchema } from "../../domain/v2/graphInterfaceAuthoring";
import type { Binding, JsonSchema, WorkflowDefinitionV2 } from "../../domain/v2/types";
import { BindingSelect } from "./BindingSelect";
import { BindingValueFields, initialLiteralValue } from "./BindingValueFields";
import { stateFieldProducers } from "../../domain/v2/dataFlow";
import { objectSchema } from "./FieldPathSelect";

const fieldKinds: Record<string, string> = { string: "文本", number: "数字", integer: "整数", boolean: "是或否", array: "列表", object: "对象", null: "空值" };

export function FieldSchema({ schema, onChange, depth = 0 }: {
  schema: JsonSchema; onChange: (value: JsonSchema) => void; depth?: number;
}) {
  const file=schema["x-file"]===true;
  const kinds = Array.isArray(schema.type) ? schema.type : [schema.type];
  const type = String(kinds.find(kind => kind !== "null") ?? (kinds.includes("null") ? "null" : schema.properties ? "object" : ""));
  const nullable = kinds.includes("null");
  const hasOtherTypes = kinds.filter(kind => kind && kind !== "null").length > 1;

  function changeType(next: string) {
    if(next==="file"||next==="files"){onChange({...fileSchema(next==="files"),title:String(schema.title??"")});return;}
    if(file){onChange({...next?{type:next}:{},title:String(schema.title??"")});return;}
    const { type: _type, items: _items, properties: _properties, required: _required, additionalProperties: _additional, ...rest } = schema;
    onChange({
      ...rest,
      ...(next ? { type: nullable && next !== "null" ? [next, "null"] : next } : {}),
      ...(next === "object" ? { properties: {}, additionalProperties: false } : {}),
      ...(next === "array" ? { items: { type: "string" } } : {}),
    });
  }

  return <div className="wf-config-section">
    <label>类型<select value={file?(type==="array"?"files":"file"):hasOtherTypes ? "$existing" : type} onChange={event => changeType(event.target.value)}>
      <option value="">任意类型</option><option value="file">文件</option><option value="files">文件列表</option>
      {hasOtherTypes ? <option value="$existing">多种类型（已保存）</option> : null}
      {Object.entries(fieldKinds).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
    </select></label>
    {file?<FileOptions schema={schema} change={onChange}/>:null}
    {!file && type && type !== "null" && !hasOtherTypes ? <label className="wf-v2-checkbox">
      <input type="checkbox" checked={nullable} onChange={event => onChange({ ...schema, type: event.target.checked ? [type, "null"] : type })}/>允许 null</label> : null}
    {!file && !hasOtherTypes && depth < 8 && type === "array" ? <fieldset className="wf-connection-card"><legend>列表元素</legend>
      <FieldSchema schema={objectSchema(schema.items)} depth={depth + 1} onChange={items => onChange({ ...schema, items })}/>
    </fieldset> : null}
    {!file && !hasOtherTypes && depth < 8 && type === "object" ? <>
      <InterfaceSchema label="对象字段" schema={schema} depth={depth + 1} onChange={onChange}/>
      <label className="wf-v2-checkbox"><input type="checkbox" checked={schema.additionalProperties !== false}
        onChange={event => onChange({ ...schema, additionalProperties: event.target.checked })}/>允许其他字段</label>
    </> : null}
  </div>;
}

export function InterfaceSchema({ label, schema, onChange, depth = 0, fieldExtra }: {
  label: string;
  schema: JsonSchema;
  onChange: (schema: JsonSchema) => void;
  depth?: number;
  fieldExtra?: (key: string, field: JsonSchema, required: boolean) => React.ReactNode;
}) {
  const [name, setName] = useState("");
  const fields = objectSchema(schema.properties);
  const required = Array.isArray(schema.required) ? schema.required : [];
  const key = name.trim();
  const available = key && !Object.prototype.hasOwnProperty.call(fields, key) && !["__proto__", "constructor", "prototype"].includes(key);

  function updateField(name: string, field: JsonSchema) {
    onChange({ ...schema, properties: { ...fields, [name]: field } });
  }

  return <section className="wf-config-section">
    <h3>{label}</h3>
    {Object.entries(fields).map(([name, value]) => {
      const field = objectSchema(value);
      const mandatory = required.includes(name);
      return <fieldset className="wf-connection-card" key={name}>
        <legend>{name}{mandatory ? " · 必填" : ""}</legend>
        <label>显示名称<input value={String(field.title ?? name)} onChange={event => updateField(name, { ...field, title: event.target.value })}/></label>
        <FieldSchema schema={field} depth={depth} onChange={next => updateField(name, next)}/>
        <label className="wf-v2-checkbox"><input type="checkbox" checked={mandatory}
          onChange={event => onChange({ ...schema, required: event.target.checked ? [...required, name] : required.filter(item => item !== name) })}/>必填</label>
        {fieldExtra?.(name, field, mandatory)}
        <button type="button" onClick={() => {
          const remaining = { ...fields };
          delete remaining[name];
          onChange({ ...schema, properties: remaining, required: required.filter(item => item !== name) });
        }}>删除字段</button>
      </fieldset>;
    })}
    <div className="wf-inline-add">
      <input aria-label={`新增${label.endsWith("字段") ? label : label + "字段"}`} placeholder="字段标识" value={name} onChange={event => setName(event.target.value)}/>
      <button type="button" disabled={!available} onClick={() => {
        onChange({ ...schema, ...(depth ? {} : { type: "object" }), properties: { ...fields, [key]: { type: "string", title: key } } });
        setName("");
      }}>添加字段</button>
    </div>
  </section>;
}

type InterfaceProps = { definition: WorkflowDefinitionV2; onChange: (definition: WorkflowDefinitionV2) => void };

export function GraphOutputFields({ definition, onChange }: InterfaceProps) {
  const producers = stateFieldProducers(definition);
  const nodeLabels = Object.fromEntries(definition.nodes.map(node => [node.id, node.label]));
  return <InterfaceSchema label="返回字段" schema={definition.outputSchema}
    onChange={schema => onChange(replaceInterfaceSchema(definition, "output", schema))}
    fieldExtra={(name, schema, required) => {
      const value = definition.outputBindings[name];
      const setBinding = (binding: Binding) => onChange({ ...definition, outputBindings: { ...definition.outputBindings, [name]: binding } });
      return <div data-config-field={`outputBindings/${name}`}>
        <span>取值来源{required ? " · 必填" : ""}</span>
        <BindingSelect ariaLabel={`返回字段 ${name} 取值`} startInputSchema={definition.inputSchema} stateSchema={definition.state.schema}
          valueSchema={schema} value={value} producers={producers} nodeLabels={nodeLabels} clearable
          onSelect={setBinding} onLiteral={() => setBinding({ source: "literal", value: initialLiteralValue(schema) })}
          onClear={() => {
            const outputBindings = { ...definition.outputBindings };
            delete outputBindings[name];
            onChange({ ...definition, outputBindings });
          }}/>
        <BindingValueFields schema={schema} binding={value} label={name} onChange={setBinding}/>
        {required && !value ? <small role="alert">请选择必填返回字段的取值来源。</small> : null}
      </div>;
    }}/>;
}

export function GraphInputMappings({ definition, onChange }: InterfaceProps) {
  const fields = objectSchema(definition.state.schema.properties);
  return <section className="wf-config-section"><h3>初始化共享状态</h3>
    {!Object.keys(fields).length ? <p>当前没有流程数据字段。</p> : null}
    {Object.entries(fields).map(([name, schema]) => {
      const value = definition.state.inputBindings[name];
      const setBinding = (binding: Binding) => onChange({ ...definition, state: { ...definition.state,
        inputBindings: { ...definition.state.inputBindings, [name]: binding },
      } });
      const targetSchema = objectSchema(schema);
      return <div key={name}>
        <span>流程数据 · {String(targetSchema.title ?? name)}</span>
        <BindingSelect ariaLabel={`初始化 ${name} 取值`} startInputSchema={definition.inputSchema} stateSchema={{}}
          valueSchema={targetSchema} value={value} unsetLabel="保留初始值" clearable onSelect={setBinding}
          onLiteral={() => setBinding({ source: "literal", value: initialLiteralValue(targetSchema) })}
          onClear={() => {
            const inputBindings = { ...definition.state.inputBindings };
            delete inputBindings[name];
            onChange({ ...definition, state: { ...definition.state, inputBindings } });
          }}/>
        <BindingValueFields schema={targetSchema} binding={value} label={name} onChange={setBinding}/>
      </div>;
    })}
  </section>;
}

export function GraphInterfaceFields({ definition, onChange }: InterfaceProps) {
  return <section>
    <InterfaceSchema label="启动输入" schema={definition.inputSchema} onChange={schema => onChange(replaceInterfaceSchema(definition, "input", schema))}/>
    <GraphInputMappings definition={definition} onChange={onChange}/>
    <GraphOutputFields definition={definition} onChange={onChange}/>
  </section>;
}
