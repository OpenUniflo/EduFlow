import {fileSchema} from "@/features/workflow/domain/v2/files";
import {FileOptions} from "@/features/workflow/editor/v2/FileInput";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { JsonSchema } from "@/features/workflow/domain/v2/types";
import { schemaDiagnostics } from "@/features/workflow/domain/v2/validation";

export function FieldEditor({
  value,
  set,
  label,
}: {
  value?: JsonSchema;
  set(schema: JsonSchema): void;
  label: string;
}) {
  const schema: JsonSchema = value ?? { type: "object", properties: {} };
  const [advanced, edit] = useState(false);
  const [raw, write] = useState("");
  const [error, fail] = useState("");
  const required = Array.isArray(schema.required) ? schema.required : [];
  const entries = Object.entries(
    (schema.properties ?? {}) as Record<string, JsonSchema>,
  );
  function update(
    index: number,
    name: string,
    spec: JsonSchema | null,
    checked: boolean,
  ) {
    if (
      !name ||
      ["__proto__", "constructor", "prototype"].includes(name) ||
      entries.some(([k], i) => k === name && index !== i)
    ) {
      fail("请使用不重复的有效字段名。");
      return false;
    }
    const keys = required.filter((k) => k !== entries[index]?.[0]);
    if (checked && spec) keys.push(name);
    if (spec) entries[index] = [name, spec];
    else entries.splice(index, 1);
    const next = {
      ...schema,
      type: "object",
      properties: Object.fromEntries(entries),
      required: keys,
    };
    if (schemaDiagnostics(next).length) {
      fail("字段设置无效，请在高级编辑中核对结构。");
      return false;
    }
    set(next);
    fail("");
    return true;
  }
  const simple =
    schema.type === "object" &&
    entries.every(
      ([, s]) =>
        s &&
        (s["x-file"]||["string", "boolean", "integer", "number"].includes(String(s.type))),
    );
  return (
    <section className="rf-fields">
      <div className="rf-line">
        <strong>{label}</strong>
        <button
          type="button"
          onClick={() => {
            write(JSON.stringify(schema, null, 2));
            edit(!advanced);
            fail("");
          }}
          disabled={advanced && !!error}
        >
          {advanced ? "返回字段" : "高级编辑"}
        </button>
      </div>
      {advanced ? (
        <label>
          {label} JSON
          <textarea
            rows={7}
            value={raw}
            onChange={(e) => {
              write(e.target.value);
              try {
                const val = JSON.parse(e.target.value);
                if (
                  !val ||
                  Array.isArray(val) ||
                  typeof val !== "object" ||
                  schemaDiagnostics(val).length
                )
                  throw Error();
                set(val);
                fail("");
              } catch {
                fail("请填写有效的 JSON Schema。");
                set({ type: "invalid" });
              }
            }}
          />
        </label>
      ) : !simple ? (
        <small>复杂字段请使用高级编辑。</small>
      ) : (
        <>
          {entries.map(([key, s], i) => {
            const must = required.includes(key);
            return (
              <div className="rf-field" key={key}>
                <input
                  aria-label={label + "字段名 " + (i + 1)}
                  defaultValue={key}
                  onBlur={(e) => {
                    if (
                      e.target.value !== key &&
                      !update(i, e.target.value.trim(), s, must)
                    )
                      e.target.value = key;
                  }}
                />
                <input
                  aria-label={label + "显示名称 " + (i + 1)}
                  placeholder="显示名称"
                  value={String(s.title ?? "")}
                  onChange={(e) =>
                    update(i, key, { ...s, title: e.target.value }, must)
                  }
                />
                <select
                  aria-label={key + " 类型"}
                  value={s["x-file"]?(s.type==="array"?"files":"file"):String(s.type)}
                  onChange={(e) =>
                    update(
                      i,
                      key,
                      { title: String(s.title ?? key), ...e.target.value.startsWith("file")?fileSchema(e.target.value==="files"):{type:e.target.value} },
                      must,
                    )
                  }
                >
                  <option value="string">文本</option>
                  <option value="number">数字</option>
                  <option value="integer">整数</option>
                  <option value="boolean">是非</option>{!label.includes("输出")&&<><option value="file">文件</option><option value="files">文件列表</option></>}
                </select>
                {s["x-file"]===true&&<FileOptions schema={s} change={next=>update(i,key,next,must)}/>}
                <label className="rf-check">
                  <input
                    type="checkbox"
                    checked={must}
                    onChange={(e) => update(i, key, s, e.target.checked)}
                  />
                  必填
                </label>
                <button
                  aria-label={"删除字段 " + key}
                  onClick={() => update(i, key, null, false)}
                >
                  <Trash2 />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="rf-soft"
            onClick={() => {
              let i = entries.length + 1;
              while (entries.some(([k]) => k === "field" + i)) i++;
              update(entries.length, "field" + i, { type: "string" }, true);
            }}
          >
            <Plus />
            添加{label.slice(0, 2)}字段
          </button>
        </>
      )}
      {error && <small role="alert">{error}</small>}
    </section>
  );
}
