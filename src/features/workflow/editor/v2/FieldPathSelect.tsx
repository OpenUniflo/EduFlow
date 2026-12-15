import type { JsonSchema, JsonValue } from "../../domain/v2/types";
import { escapePointer, resolveFormSchema } from "./SchemaForm";

export function objectSchema(value: JsonValue | undefined): JsonSchema {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function fieldPaths(root: JsonSchema, schema = root, parent = "", trail = "", depth = 0): { pointer: string; label: string; schema: JsonSchema }[] {
  if (depth >= 8) return [];
  const properties = objectSchema(resolveFormSchema(schema, root).properties);
  if(schema["x-file"] && schema.type==="object"){
    return Object.entries({name:"文件名称",extension:"扩展名",mime:"文件类型",size:"大小（字节）"}).map(([key,title])=>({pointer:parent+"/"+key,label:trail+" › "+title,schema:{type:key==="size"?"integer":"string",title}}));
  }
  return Object.entries(properties).flatMap(([key, value]) => {
    const child = resolveFormSchema(objectSchema(value), root);
    const pointer = parent + "/" + escapePointer(key);
    const label = [trail, child.title || key].filter(Boolean).join(" › ");
    return [{ pointer, label, schema: child }, ...fieldPaths(root, child, pointer, label, depth + 1)];
  });
}

export function FieldPathSelect({ label, schema, value, onChange, accept, required = false }: {
  label: string;
  schema: JsonSchema;
  value: string;
  onChange: (path: string) => void;
  accept?: (schema: JsonSchema) => boolean;
  required?: boolean;
}) {
  const options = fieldPaths(schema).filter(field => !accept || accept(field.schema));
  return <label>{label}{required ? <span className="wf-required">＊必填</span> : null}
    <select value={value} aria-label={label} aria-required={required}
      aria-invalid={required && !value} onChange={event => onChange(event.target.value)}>
      <option value="">选择字段</option>
      {value && !options.some(option => option.pointer === value) ? <option value={value}>{value}（已保存）</option> : null}
      {options.map(option => <option key={option.pointer} value={option.pointer}>{option.label}</option>)}
    </select>
  </label>;
}
