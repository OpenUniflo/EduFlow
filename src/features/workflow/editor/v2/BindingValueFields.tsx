import type { Binding, JsonSchema, JsonValue } from "../../domain/v2/types";
import { resolveFormSchema, SchemaForm } from "./SchemaForm";

/** Initial literal value for a parameter's sub-Schema, so switching modes stays schema-valid. */
export function initialLiteralValue(schema: JsonSchema): JsonValue {
  const resolved = resolveFormSchema(schema, schema);
  if (resolved.const !== undefined) return resolved.const;
  if (Array.isArray(resolved.enum) && resolved.enum.length) return resolved.enum[0];
  const type = Array.isArray(resolved.type) ? resolved.type.find(item => item !== "null") : resolved.type;
  if (type === "object") return {};
  if (type === "array") return [];
  if (type === "boolean") return false;
  if (type === "number" || type === "integer") return 0;
  if (type === "null") return null;
  return "";
}

function LiteralControl({ schema, value, label, readOnly, onChange }: { schema: JsonSchema; value: JsonValue; label: string; readOnly: boolean; onChange: (value: JsonValue) => void }) {
  const resolved = resolveFormSchema(schema, schema);
  const type = resolved.type;
  if (resolved.const !== undefined) return <span className="wf-params-literal-const">{JSON.stringify(resolved.const)}</span>;
  if (Array.isArray(resolved.enum)) {
    const enumValues = resolved.enum as JsonValue[];
    const index = enumValues.findIndex(item => JSON.stringify(item) === JSON.stringify(value));
    return <select aria-label={`${label} 固定值`} disabled={readOnly} value={index} onChange={event => { const next = Number(event.target.value); onChange(next < 0 ? null : enumValues[next]); }}><option value={-1}>请选择</option>{enumValues.map((item, itemIndex) => <option key={itemIndex} value={itemIndex}>{typeof item === "string" ? item : JSON.stringify(item)}</option>)}</select>;
  }
  if (type === "boolean") return <input type="checkbox" role="switch" aria-label={`${label} 固定值`} checked={value === true} disabled={readOnly} onChange={event => onChange(event.target.checked)} />;
  if (type === "number" || type === "integer") return <input type="number" aria-label={`${label} 固定值`} readOnly={readOnly} step={type === "integer" ? 1 : "any"} value={typeof value === "number" ? value : ""} onChange={event => onChange(event.target.value === "" ? null : event.target.valueAsNumber)} />;
  if (type === "string") {
    const text = typeof value === "string" ? value : "";
    const multiline = text.includes("\n") || typeof resolved.maxLength === "number" && resolved.maxLength > 120;
    return multiline
      ? <textarea aria-label={`${label} 固定值`} readOnly={readOnly} rows={3} value={text} onChange={event => onChange(event.target.value)} />
      : <input type="text" aria-label={`${label} 固定值`} readOnly={readOnly} value={text} onChange={event => onChange(event.target.value)} />;
  }
  if (type === "null") return <span className="wf-params-literal-const">null</span>;
  return <fieldset disabled={readOnly} className="wf-params-literal">
    <SchemaForm schema={schema} value={value} label={`${label} 固定值`} prefix={`fixed-${label}`} showValidation={false} onChange={onChange}/>
  </fieldset>;
}


export function BindingValueFields({ binding, schema, label, readOnly = false, onChange }: {
  binding?: Binding;
  schema: JsonSchema;
  label: string;
  readOnly?: boolean;
  onChange: (binding: Binding) => void;
}) {
  if (!binding) return null;
  if (binding.source === "literal") return <LiteralControl schema={schema} value={binding.value} label={label}
    readOnly={readOnly} onChange={value => onChange({ source: "literal", value })}/>;
  const fallback = binding.onMissing;
  const setDefault = (value: JsonValue) => onChange({ ...binding, onMissing: { mode: "default", value } });
  return <details className="wf-params-literal" open={fallback.mode === "default" || undefined}>
    <summary>缺值处理{fallback.mode === "default" ? " · 使用默认值" : ""}</summary>
    <label>来源缺值时<select value={fallback.mode} disabled={readOnly} onChange={event => {
      if (event.target.value === "default") setDefault(schema.default !== undefined ? schema.default : initialLiteralValue(schema));
      else onChange({ ...binding, onMissing: { mode: "error" } });
    }}><option value="error">报错</option><option value="default">使用默认值</option></select></label>
    {fallback.mode === "default" ? <LiteralControl schema={schema} value={fallback.value} label={label + " 默认值"}
      readOnly={readOnly} onChange={setDefault}/> : null}
  </details>;
}
