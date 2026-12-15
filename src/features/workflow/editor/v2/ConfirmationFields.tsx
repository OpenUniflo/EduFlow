import { useState } from "react";
import { nodeAuthoring, type InteractionPresentation, type NodeInteraction } from "../../domain/v2/authoring";
import type { JsonSchema, JsonValue, WorkflowDefinitionV2, WorkflowNodeV2 } from "../../domain/v2/types";

import { FieldPathSelect, fieldPaths, objectSchema } from "./FieldPathSelect";
import { FieldSchema } from "./GraphInterfaceFields";
import { ResponsePresentation, responsePresentation } from "./ResponsePresentation";
import { SchemaForm, valueAt } from "./SchemaForm";
import { bindingOptionReason } from "./BindingSelect";

type Fact = NonNullable<InteractionPresentation["summary"]>[number];

function inferSampleSchema(value: JsonValue | undefined): JsonSchema {
  if (Array.isArray(value)) return { type: "array", items: inferSampleSchema(value[0]) };
  if (value && typeof value === "object") return { type: "object", properties: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, inferSampleSchema(item)])) };
  return value === undefined || value === null ? {} : { type: typeof value };
}

function FactFields({ title, facts, schema, limit, onChange }: {
  title: string; facts: Fact[]; schema: JsonSchema; limit: number; onChange: (facts: Fact[]) => void;
}) {
  const firstPath = fieldPaths(schema)[0]?.pointer;
  return <fieldset className="wf-connection-card"><legend>{title}</legend>
    {facts.map((fact, index) => {
      const update = (patch: Partial<Fact>) => onChange(facts.map((item, i) => i === index ? { ...item, ...patch } : item));
      return <div className="wf-config-section" key={index}>
        <label>显示名称<input required defaultValue={fact.label} onBlur={event => { const label = event.target.value.trim(); if (label) update({ label }); else event.target.value = fact.label; }}/></label>
        <FieldPathSelect label="显示字段" schema={schema} value={fact.path} required
          onChange={path => { if (path) update({ path }); }}/>
        <FieldPathSelect label="备用字段（可选）" schema={schema} value={fact.fallbackPath ?? ""}
          onChange={fallbackPath => onChange(facts.map((item, i) => {
            if (i !== index) return item;
            const { fallbackPath: _, ...rest } = item;
            return fallbackPath ? { ...rest, fallbackPath } : rest;
          }))}/>
        <label>空值提示<input maxLength={200} value={fact.emptyText ?? ""} onChange={event => update({ emptyText: event.target.value })}/></label>
        <label className="wf-v2-checkbox"><input type="checkbox" checked={Boolean(fact.link)}
          onChange={event => update({ link: event.target.checked })}/>显示为原文链接</label>
        <button type="button" onClick={() => onChange(facts.filter((_, i) => index !== i))}>删除显示项</button>
      </div>;
    })}
    <button type="button" disabled={!firstPath || facts.length >= limit}
      onClick={() => { if (firstPath) onChange([...facts, { label: `项目 ${facts.length + 1}`, path: firstPath }]); }}>添加显示项</button>
    {!firstPath ? <small>添加流程字段或运行一次以获得可选字段。</small> : null}
  </fieldset>;
}

export function ConfirmationFields({ node, graph, onChange, part, samples = {} }: {
  node: WorkflowNodeV2;
  graph: WorkflowDefinitionV2;
  onChange: (patch: Partial<WorkflowNodeV2>) => void;
  part: "reads" | "rules" | "outputs";
  samples?: Record<string, JsonValue>;
}) {
  const [newField, setNewField] = useState("");
  const interaction = nodeAuthoring(node).interrupt;
  if (!interaction) return <p role="alert">缺少确认表单。请重新添加人工确认节点。</p>;
  const fields = (interaction.schema.properties ?? {}) as Record<string, JsonSchema>;
  const required = (interaction.schema.required ?? []) as string[];
  const choices = interaction.presentation?.choices;
  const quickResponse = interaction.presentation?.quickResponse;
  const update = (patch: Partial<NodeInteraction>) => {
    onChange({ config: { authoring: { interrupt: { ...interaction, ...patch } } as unknown as JsonValue } });
  };
  const updateField = (name: string, schema: JsonSchema) => {
    update({ schema: { ...interaction.schema, properties: { ...fields, [name]: schema } } });
  };
  const name = newField.trim();
  const stateSchema = graph.state.schema;
  const sources = fieldPaths(stateSchema);
  const choiceSchema = sources.find(field => field.pointer === choices?.source)?.schema;
  const sampleList = choices ? valueAt(samples, choices.source) : undefined;
  const declaredItem = objectSchema(choiceSchema?.items);
  const itemSchema = Object.keys(objectSchema(declaredItem.properties)).length
    ? declaredItem : inferSampleSchema(Array.isArray(sampleList) ? sampleList[0] : undefined);
  const availableState = { ...stateSchema, properties: { ...objectSchema(inferSampleSchema(samples).properties), ...objectSchema(stateSchema.properties) } };

  const updatePresentation = (patch: Partial<InteractionPresentation>) => update({ presentation: { ...interaction.presentation, ...patch } });
  if (part === "reads") return <div className="wf-confirmation-fields">
    <FactFields title="确认摘要" schema={availableState} facts={interaction.presentation?.summary ?? []} limit={10} onChange={summary => updatePresentation({ summary })}/>
    <fieldset className="wf-connection-card"><legend>动态单选</legend>
      <label>回应字段<select value={choices?.field ?? ""} onChange={event => {
        const field = event.target.value;
        const presentation = { ...interaction.presentation };
        if (field) {
          const list = sources.find(entry => entry.schema.type === "array");
          const items = objectSchema(list?.schema.items);
          const first = fieldPaths(items).find(entry => entry.schema.type === "string")?.pointer ?? "/id";
          presentation.choices = { field, label: String(fields[field].title ?? field), source: list?.pointer ?? "/options", value: first, title: first, facts: [] };
        } else delete presentation.choices;
        update({ presentation });
      }}><option value="">不使用动态单选</option>{Object.keys(fields).filter(key => fields[key].type === "string").map(key => <option key={key}>{key}</option>)}</select></label>
      {choices ? <>
        <div data-config-field="response/choices/source"><FieldPathSelect label="候选列表来源" schema={stateSchema} value={choices.source}
          accept={schema => schema.type === "array" || !schema.type} required onChange={source => { if (source) updatePresentation({ choices: { ...choices, source } }); }}/></div>
        <label>候选区标题<input required defaultValue={choices.label} onBlur={event => { const label = event.target.value.trim(); if (label) updatePresentation({ choices: { ...choices, label } }); else event.target.value = choices.label; }}/></label>
        <FieldPathSelect label="选中的提交值" schema={itemSchema} value={choices.value} required
          accept={schema => !schema.type || schema.type === "string"} onChange={value => { if (value) updatePresentation({ choices: { ...choices, value } }); }}/>
        <FieldPathSelect label="候选的显示名称" schema={itemSchema} value={choices.title} required
          onChange={title => { if (title) updatePresentation({ choices: { ...choices, title } }); }}/>
        <label className="wf-v2-checkbox"><input type="checkbox" checked={choices.required !== false}
          onChange={event => {
            const mandatory = event.target.checked;
            update({ presentation: { ...interaction.presentation, choices: { ...choices, required: mandatory } },
              schema: { ...interaction.schema, required: mandatory ? [...new Set([...required, choices.field])] : required.filter(key => key !== choices.field) } });
          }}/>必须选择一项</label>
        {!fieldPaths(itemSchema).length ? <small>候选列表没有已知的元素字段。先在「数据」声明列表元素，或运行上游获取样本。</small> : null}
        <FactFields title="候选详情" schema={itemSchema} facts={choices.facts} limit={6} onChange={facts => updatePresentation({ choices: { ...choices, facts } })}/>
      </> : null}
    </fieldset>
  </div>;

  if (part === "outputs") return <div className="wf-confirmation-fields">{Object.entries(fields).map(([field, schema]) => {
    const target = interaction.resumeWrites[field];
    return <fieldset className="wf-connection-card" key={field}><legend>{String(schema.title || field)}</legend>
      <label>回应写入流程数据<select aria-label={`回应写入流程数据 · ${field}`} value={target ?? ""} onChange={event => {
        const writes = { ...interaction.resumeWrites };
        if (event.target.value) writes[field] = event.target.value;
        else delete writes[field];
        update({ resumeWrites: writes, ...(interaction.writeIfMissing ? { writeIfMissing: interaction.writeIfMissing.filter(key => key in writes) } : {}) });
      }}>
        <option value="">不写入</option>{Object.entries(objectSchema(stateSchema.properties)).map(([key, value]) => {
          const reason = bindingOptionReason(schema, objectSchema(value));
          const duplicate = Object.entries(interaction.resumeWrites).some(([name, dest]) => name !== field && key === dest);
          return <option key={key} value={key} disabled={Boolean(reason || duplicate)}>{key}{duplicate ? "（已被其他字段写入）" : reason ? `（${reason}）` : ""}</option>;
        })}
      </select></label>
      {target ? <label className="wf-v2-checkbox"><input type="checkbox" checked={interaction.writeIfMissing?.includes(field) ?? false}
        onChange={event => update({ writeIfMissing: event.target.checked ? [...(interaction.writeIfMissing ?? []), field] : (interaction.writeIfMissing ?? []).filter(key => key !== field) })}/>仅允许补齐当前为空的值</label> : null}
    </fieldset>;
  })}</div>;
  const preview = responsePresentation(interaction, interaction.schema, samples);
  return <div className="wf-confirmation-fields">
    <label>表单标题 <span className="wf-required">＊必填</span><input required maxLength={300} value={interaction.title} onChange={event => update({ title: event.target.value })}/></label>
    <label>提交按钮名称<input maxLength={80} placeholder="提交回应并继续" value={interaction.submitLabel ?? ""} onChange={event => {
      const { submitLabel: _, ...rest } = interaction;
      const label = event.target.value;
      onChange({ config: { authoring: { interrupt: { ...rest, ...(label.trim() ? { submitLabel: label } : {}) } } as unknown as JsonValue } });
    }}/></label>
    {Object.entries(fields).map(([field, schema]) => <fieldset className="wf-connection-card" key={field}>
      <legend>{field}</legend>
      <label>显示名称<input value={String(schema.title ?? field)} onChange={event => updateField(field, { ...schema, title: event.target.value })}/></label>
      <FieldSchema schema={schema} onChange={next => updateField(field, next)}/>
      {schema.type === "string" && choices?.field !== field ? <label>固定选项（用逗号分隔）
        <input key={field} defaultValue={Array.isArray(schema.enum) ? schema.enum.join("，") : ""} onBlur={event => {
          const options = [...new Set(event.target.value.split(/[，,]/).map(value => value.trim()).filter(Boolean))];
          const { enum: _, ...base } = schema;
          updateField(field, options.length ? { ...base, enum: options } : base);
        }}/>
      </label> : null}
      <label className="wf-v2-checkbox"><input type="checkbox" checked={required.includes(field)} onChange={event => update({
        schema: { ...interaction.schema, required: event.target.checked ? [...required, field] : required.filter(key => key !== field) },
      })}/>必填</label>
      <button type="button" onClick={() => {
        const properties = { ...fields };
        const resumeWrites = { ...interaction.resumeWrites };
        const presentation = { ...interaction.presentation };
        delete properties[field];
        delete resumeWrites[field];
        if (presentation.choices?.field === field) delete presentation.choices;
        if (presentation.quickResponse?.field === field) delete presentation.quickResponse;
        if (presentation.checklist) presentation.checklist = { ...presentation.checklist, fields: presentation.checklist.fields.filter(key => key !== field) };
        update({ schema: { ...interaction.schema, properties, required: required.filter(key => key !== field) }, resumeWrites, presentation,
          ...(interaction.writeIfMissing ? { writeIfMissing: interaction.writeIfMissing.filter(key => key !== field) } : {}) });
      }}>删除回应字段</button>
    </fieldset>)}
    <div className="wf-inline-add">
      <input aria-label="回应字段名称" value={newField} placeholder="新增回应字段" onChange={event => setNewField(event.target.value)}/>
      <button type="button" disabled={!name || Object.prototype.hasOwnProperty.call(fields, name) || ["__proto__", "constructor", "prototype"].includes(name)} onClick={() => {
        update({ schema: { ...interaction.schema, properties: { ...fields, [name]: { type: "string", title: name, minLength: 1 } }, required: [...required, name] } });
        setNewField("");
      }}>添加字段</button>
    </div>
    <fieldset className="wf-connection-card">
      <legend>快捷按钮</legend>
      <label>快捷按钮回应字段<select value={quickResponse?.field ?? ""} onChange={event => {
        const presentation = { ...interaction.presentation };
        const field = event.target.value;
        if (field) presentation.quickResponse = { field, label: String(fields[field].title ?? field), availableWhen: "/showQuickResponse" };
        else delete presentation.quickResponse;
        update({ presentation });
      }}>
        <option value="">未设置</option>
        {Object.keys(fields).filter(key => fields[key].type === "boolean" && !required.includes(key) && interaction.resumeWrites[key]).map(key => <option key={key}>{key}</option>)}
      </select></label>
      {quickResponse ? <>
        <label>快捷按钮名称<input key={quickResponse.field} maxLength={80} defaultValue={quickResponse.label} onBlur={event => {
          const label = event.target.value.trim();
          if (label) update({ presentation: { ...interaction.presentation, quickResponse: { ...quickResponse, label } } });
        }}/></label>
        <FieldPathSelect label="快捷按钮显示条件" schema={stateSchema} value={quickResponse.availableWhen} required
          accept={schema => !schema.type || schema.type === "boolean"}
          onChange={availableWhen => { if (availableWhen) updatePresentation({ quickResponse: { ...quickResponse, availableWhen } }); }}/>
      </> : null}
    </fieldset>
    <fieldset className="wf-connection-card">
      <legend>待补齐清单</legend>
      {Object.keys(interaction.resumeWrites).filter(field => fields[field]).map(field => <label className="wf-v2-checkbox" key={field}>
        <input type="checkbox" checked={interaction.presentation?.checklist?.fields.includes(field) ?? false} onChange={event => {
          const list = interaction.presentation?.checklist?.fields ?? [];
          updatePresentation({ checklist: { ...interaction.presentation?.checklist,
            fields: event.target.checked ? [...list, field].slice(0, 12) : list.filter(key => key !== field) } });
        }}/>{String(fields[field].title ?? field)}
      </label>)}
      <label className="wf-v2-checkbox"><input type="checkbox" checked={interaction.presentation?.checklist?.onlyMissing ?? false}
        onChange={event => updatePresentation({ checklist: { fields: interaction.presentation?.checklist?.fields ?? [], onlyMissing: event.target.checked } })}/>只显示尚未填写的项目</label>
    </fieldset>
    <details><summary>预览确认表单</summary>
      <fieldset disabled className="wf-config-section">
        <h3>{interaction.title}</h3>
        {preview ? <ResponsePresentation model={preview} value={{}} onChange={() => undefined}/> : null}
        <SchemaForm schema={interaction.schema} value={{}} hiddenFields={preview?.hiddenFields} prefix={node.id + "-preview"}
          label="回应字段" onChange={() => undefined}/>
        {preview?.quickResponse ? <button type="button">{preview.quickResponse.label}</button> : null}
        <button type="button">{interaction.submitLabel || "提交回应并继续"}</button>
      </fieldset>
    </details>
  </div>;
}
