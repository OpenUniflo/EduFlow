import { useState } from "react";
import type { Binding, JsonSchema, JsonValue, WorkflowNodeV2 } from "../../domain/v2/types";
import { BindingSelect } from "./BindingSelect";
import { fieldPaths } from "./FieldPathSelect";
import { JsonField } from "./JsonField";
import { SchemaForm } from "./SchemaForm";

type Rule = Record<string, JsonValue>;
type Case = { id: string; priority: number; label?: string; predicate: Rule };
type Schemas = { inputSchema: JsonSchema; stateSchema: JsonSchema };
type RuleEditorProps = Schemas & { rule: Rule; onChange: (rule: Rule) => void };
const operations = { exists: "字段存在", nonEmpty: "文本或列表非空", eq: "等于", ne: "不等于", gt: "大于", gte: "大于或等于", lt: "小于", lte: "小于或等于", and: "全部满足", or: "任一满足", not: "取反", function: "注册判断函数" };
const isExistence = (op: string) => op === "exists" || op === "nonEmpty";
const asBinding = (value: JsonValue | undefined) => value as Binding | undefined;
const bindingValue = (value: Binding) => value as unknown as JsonValue;

function casesOf(node: WorkflowNodeV2) {
  return (Array.isArray(node.config.cases) ? node.config.cases as unknown as Case[] : []).slice().sort((a, b) => a.priority - b.priority);
}

function blankRule({ inputSchema, stateSchema }: Schemas): Rule {
  const state = fieldPaths(stateSchema)[0];
  const input = fieldPaths(inputSchema)[0];
  return { op: "exists", source: state ? "state" : "input", pointer: state?.pointer ?? input?.pointer ?? "" };
}

function ruleSources(rule: Rule): { source: string; pointer: string }[] {
  if (rule.op === "and" || rule.op === "or") return Array.isArray(rule.children) ? (rule.children as Rule[]).flatMap(child => ruleSources(child ?? {})) : [];
  if (rule.op === "not") return ruleSources((rule.child as Rule | undefined) ?? {});
  if (isExistence(String(rule.op))) return [{ source: String(rule.source), pointer: String(rule.pointer) }];
  return [asBinding(rule.left), asBinding(rule.right), asBinding(rule.value)]
    .flatMap(binding => binding && binding.source !== "literal" ? [binding] : []);
}

export function RouterReads({ node, inputSchema, stateSchema }: Schemas & { node: WorkflowNodeV2 }) {
  const fields = new Set(casesOf(node).flatMap(entry => ruleSources(entry.predicate ?? {})).map(({ source, pointer }) => {
    const label = fieldPaths(source === "input" ? inputSchema : stateSchema).find(field => field.pointer === pointer)?.label;
    return pointer ? (source === "input" ? "启动输入" : "流程数据") + " › " + (label ?? pointer) : "";
  }).filter(Boolean));
  return fields.size ? <ul className="wf-data-list">{[...fields].map(field => <li key={field}>{field}</li>)}</ul> : <p>下方的判断规则尚未引用输入字段。</p>;
}

function RuleOperand({ label, value, schemas, schema, allowLiteral, onChange }: {
  label: string; value?: Binding; schemas: Schemas; schema?: JsonSchema; allowLiteral?: boolean; onChange: (value: Binding) => void;
}) {
  return <div className="wf-config-section">
    <span>{label} <span className="wf-required">＊必填</span></span>
    <BindingSelect ariaLabel={label} startInputSchema={schemas.inputSchema} stateSchema={schemas.stateSchema} valueSchema={schema}
      value={value} onSelect={onChange} onLiteral={allowLiteral ? () => onChange({ source: "literal", value: schema?.type === "number" || schema?.type === "integer" ? 0 : schema?.type === "boolean" ? false : schema?.type === "array" ? [] : schema?.type === "object" ? {} : "" }) : undefined} />
    {value?.source === "literal" ? <SchemaForm label={label + "固定值"} schema={schema ?? {}} value={value.value}
      onChange={next => onChange({ source: "literal", value: next })}/> : null}
  </div>;
}

function RuleEditor({ rule, inputSchema, stateSchema, onChange }: RuleEditorProps) {
  const op = String(rule.op ?? "");
  const schemas = { inputSchema, stateSchema };
  const existence = isExistence(op);
  const group = op === "and" || op === "or";
  const children = Array.isArray(rule.children) ? rule.children as Rule[] : [];
  const field = existence && rule.pointer ? { source: rule.source, pointer: rule.pointer, onMissing: { mode: "error" } } as Binding : undefined;
  const left = existence ? field : asBinding(rule.left);
  const right = asBinding(rule.right);
  const numeric = ["gt", "gte", "lt", "lte"].includes(op);
  const comparisonSchema = numeric ? { type: "number" } : undefined;
  const knownSchema = (binding: Binding | undefined) => binding && binding.source !== "literal"
    ? fieldPaths(binding.source === "input" ? inputSchema : stateSchema).find(field => field.pointer === binding.pointer)?.schema
    : undefined;

  function changeOperator(next: string) {
    if (next === "and" || next === "or") { onChange({ op: next, children: group ? children : [rule] }); return; }
    if (next === "not") { onChange({ op: next, child: rule }); return; }
    if (isExistence(next)) {
      onChange(left && (left.source === "input" || left.source === "state")
        ? { op: next, source: left.source, pointer: left.pointer }
        : { ...blankRule(schemas), op: next });
      return;
    }
    const operand = left ?? asBinding(rule.value) ?? { source: "literal", value: next === "function" ? false : "" };
    if (next === "function") { onChange({ op: next, functionRef: "edu.truthy", functionVersion: 1, value: bindingValue(operand) }); return; }
    onChange({ op: next, left: bindingValue(operand), right: bindingValue(right ?? { source: "literal", value: ["gt", "gte", "lt", "lte"].includes(next) ? 0 : "" }) });
  }

  return <div className="wf-config-section">
    <label>判断方式<select value={op} onChange={event => changeOperator(event.target.value)}>
      {!Object.prototype.hasOwnProperty.call(operations, op) ? <option value={op}>选择判断方式</option> : null}
      {Object.entries(operations).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    {group ? <>
      {children.map((child, index) => <fieldset className="wf-connection-card" key={index}>
        <legend>条件 {index + 1}</legend>
        <RuleEditor rule={child} {...schemas} onChange={next => onChange({ ...rule, children: children.map((item, i) => i === index ? next : item) })}/>
        <button type="button" disabled={children.length === 1} onClick={() => onChange({ ...rule, children: children.filter((_, i) => i !== index) })}>删除此条件</button>
      </fieldset>)}
      <button type="button" onClick={() => onChange({ ...rule, children: [...children, blankRule(schemas)] })}>添加条件</button>
    </> : null}
    {op === "not" ? <fieldset className="wf-connection-card"><legend>取反条件</legend>
      <RuleEditor rule={(rule.child as Rule) ?? blankRule(schemas)} {...schemas} onChange={child => onChange({ ...rule, child })}/>
    </fieldset> : null}
    {existence ? <RuleOperand label="读取字段" schemas={schemas} value={left} schema={op === "nonEmpty" ? { type: ["array", "string"] } : undefined}
      onChange={binding => { if (binding.source === "input" || binding.source === "state") onChange({ op, source: binding.source, pointer: binding.pointer }); }}/> : null}
    {op === "function" ? <>
      <label>判断函数<select value={String(rule.functionRef)} onChange={event => onChange({ ...rule, functionRef: event.target.value })}>
        <option value="edu.truthy">值为真</option><option value="edu.positive">数值大于 0</option>
      </select></label>
      <RuleOperand label="判断值" schemas={schemas} allowLiteral value={asBinding(rule.value)}
        onChange={binding => onChange({ ...rule, value: bindingValue(binding) })}/>
    </> : null}
    {["eq", "ne", "gt", "gte", "lt", "lte"].includes(op) ? <>
      <RuleOperand label="左侧值" schemas={schemas} schema={comparisonSchema ?? knownSchema(right)} allowLiteral value={left}
        onChange={binding => onChange({ ...rule, left: bindingValue(binding) })}/>
      <RuleOperand label="右侧值" schemas={schemas} schema={comparisonSchema ?? knownSchema(left)} allowLiteral value={right}
        onChange={binding => onChange({ ...rule, right: bindingValue(binding) })}/>
    </> : null}
  </div>;
}

export function RouterFields({ node, inputSchema, stateSchema, onChange, onRemoveOutlet, mode = "rules" }: Schemas & {
  node: WorkflowNodeV2;
  onChange: (patch: Partial<WorkflowNodeV2>) => void;
  onRemoveOutlet: (id: string) => void;
  mode?: "rules" | "outlets";
}) {
  const [expert, setExpert] = useState<string | null>(null);
  const cases = casesOf(node);
  const patch = (config: Record<string, JsonValue>) => onChange({ config: { ...node.config, ...config } });
  const update = (next: Case[]) => patch({ cases: next as unknown as JsonValue });
  const schemas = { inputSchema, stateSchema };

  if (mode === "rules") return <div className="wf-config-section">{cases.map((item, index) => {
    const rule = item.predicate ?? {};
    const modify = (predicate: Rule) => update(cases.map(entry => entry.id === item.id ? { ...entry, predicate } : entry));
    return <fieldset className="wf-connection-card" key={item.id}>
      <legend>{item.label || `分支 ${index + 1}`}</legend>
      <RuleEditor rule={rule} {...schemas} onChange={modify}/>
      <button type="button" className="wf-text-button" onClick={() => setExpert(expert === item.id ? null : item.id)}>{expert === item.id ? "收起规则 JSON" : "查看规则 JSON"}</button>
      {expert === item.id ? <JsonField label={`分支 ${index + 1} 条件`} fieldId={`${node.id}-case-${item.id}`} ownerNodeId={node.id} value={rule} onChange={modify}/> : null}
    </fieldset>;
  })}{!cases.length ? <p>添加判断规则，或配置「否则」出口直接继续。</p> : null}<button type="button" onClick={() => {
    let number = cases.length + 1;
    while (cases.some(item => item.id === `branch_${number}`)) number++;
    update([...cases, { id: `branch_${number}`, priority: (cases[cases.length - 1]?.priority ?? 0) + 1, predicate: blankRule(schemas) }]);
  }}>添加条件分支</button></div>;

  return <div className="wf-config-section">
    <label>匹配方式<select aria-label="路由匹配方式" value={String(node.config.mode ?? "first")} onChange={event => patch({ mode: event.target.value })}>
      <option value="first">首个匹配出口</option><option value="all">全部匹配出口（并行）</option>
    </select></label>
    {cases.map((item, index) => <fieldset className="wf-connection-card" key={item.id}>
      <legend>优先级 {index + 1}</legend>
      <label>分支名称<input value={item.label ?? ""} placeholder={`分支 ${index + 1}`} onChange={event => update(cases.map(entry => entry.id === item.id ? { ...entry, label: event.target.value } : entry))}/></label>
      <div className="wf-inline-add">
        <button type="button" disabled={!index} onClick={() => {
          const next = [...cases];
          [next[index - 1], next[index]] = [next[index], next[index - 1]];
          update(next.map((entry, priority) => ({ ...entry, priority: priority + 1 })));
        }}>上移</button>
        <button type="button" onClick={() => onRemoveOutlet(item.id)}>删除分支</button>
      </div>
    </fieldset>)}
    <label>否则出口名称<input value={String(node.config.defaultLabel ?? "")} placeholder="否则" onChange={event => patch({ defaultLabel: event.target.value })}/></label>
  </div>;
}
