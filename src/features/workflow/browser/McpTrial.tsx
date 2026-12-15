import { useState } from "react";
import { obj, workflowFileUploadsEnabled, uploadDisabledMessage } from "../domain/v2/files";
import type { JsonValue, JsonSchema } from "../domain/v2/types";
import type { DiscoveredBrowserTool } from "./browserTools";
import { permission } from "./McpPermissions";
import { uploadFile } from "./workflowFiles";
import { toolArguments } from "./fileArguments";
import type { BrowserToolDraft } from "./browserToolTypes";

type Values = Record<string, JsonValue>;
const required = (schema: JsonSchema) =>
  Array.isArray(schema.required) ? schema.required : [];
function preferred(t: DiscoveredBrowserTool) {
  return t.readOnly && !t.destructive && !required(t.inputSchema).length;
}
export function trialValue(type: unknown, value: string): JsonValue {
  if (type === "number" || type === "integer") return Number(value);
  if (type === "boolean") return value === "true";
  if (type === "object" || type === "array") return JSON.parse(value);
  return value;
}

export function McpTrial({
  tools,
  draft,
  busy,
  lock,
  verify,
}: {
  tools: DiscoveredBrowserTool[];
  draft: BrowserToolDraft;
  busy: boolean;
  lock: (b: boolean) => void;
  verify: (tool: DiscoveredBrowserTool, values: Values) => Promise<void>;
}) {
  const [name, pick] = useState(
    (tools.find(preferred) ?? tools.find((t) => t.readOnly) ?? tools[0])
      .externalName,
  );
  const tool = tools.find((t) => t.externalName === name) ?? tools[0];
  const [fields, set] = useState<Record<string, string>>({});
  const [files, choose] = useState<Record<string, File | undefined>>({});
  const [notice, show] = useState("");
  const schema = tool.inputSchema;
  const params = Object.entries(obj(schema.properties));
  async function test() {
    const values: Values = Object.create(null);
    const modes: Values = Object.create(null);
    try {
      for (const [k, s] of params) {
        if (Object.prototype.hasOwnProperty.call(files, k) && files[k])
          continue;
        const text = Object.prototype.hasOwnProperty.call(fields, k)
          ? fields[k]
          : "";
        if (text === "") {
          if (required(schema).includes(k)) throw Error("请填写 " + k);
          continue;
        }
        values[k] = trialValue(obj(s).type, text);
      }
      if (!params.length && fields.json)
        Object.assign(values, JSON.parse(fields.json));
      const names = Object.values(files).flatMap((f) => (f ? [f.name] : []));
      if (
        !window.confirm(
          [
            new URL(draft.url).origin,
            tool.externalName + " · " + permission(tool),
            names.length
              ? "发送原文件 · " + names.join("、")
              : "参数 · " + Object.keys(values).join("、"),
            "将真实调用工具，可能产生费用或写入数据。确认验证？",
          ].join("\n"),
        )
      )
        return;
      lock(true);
      show("正在验证…");
      for (const [key, file] of Object.entries(files))
        if (file) {
          values[key] = await uploadFile(file, show);
          modes[key] = "base64";
        }
      const args = await toolArguments(
        { ...draft, id: "trial", version: 0, tools: [] },
        { input: values, ref: "", digest: "", fileModes: modes },
        AbortSignal.timeout(30000),
        true,
      );
      show("");
      await verify(tool, args.input);
    } catch (error) {
      show(
        error instanceof SyntaxError
          ? "请检查 JSON 格式。"
          : error instanceof Error
            ? error.message
            : "验证失败。",
      );
    } finally {
      lock(false);
    }
  }
  return (
    <section className="wf-mcp-check">
      <strong>已发现 {tools.length} 个工具 · 待验证</strong>
      <p>请试调一个工具确认服务可用。优先选择无需参数的只读工具。</p>
      <label>
        验证工具
        <select
          disabled={busy}
          value={tool.externalName}
          onChange={(e) => {
            pick(e.target.value);
            set({});
            choose({});
            show("");
          }}
        >
          {tools.map((t) => (
            <option key={t.externalName} value={t.externalName}>
              {t.name} · {t.externalName} · {permission(t)}
            </option>
          ))}
        </select>
      </label>
      <p>{tool.description}</p>
      <div className="wf-mcp-params" key={tool.externalName}>
        {params.map(([k, v]) => {
          const spec = obj(v),
            options = Array.isArray(spec.enum)
              ? spec.enum.map(String)
              : spec.type === "boolean"
                ? ["true", "false"]
                : null;
          const file = spec.contentEncoding === "base64" || /base_?64/i.test(k);
          const text = Object.prototype.hasOwnProperty.call(fields, k)
            ? fields[k]
            : "";
          return (
            <label key={k}>
              {k}
              {required(schema).includes(k) ? " *" : ""}
              {file && !workflowFileUploadsEnabled ? (
                <small>{uploadDisabledMessage}</small>
              ) : file ? (
                <input
                  type="file"
                  disabled={busy}
                  onChange={(e) =>
                    choose({ ...files, [k]: e.target.files?.[0] })
                  }
                />
              ) : options ? (
                <select
                  disabled={busy}
                  value={text}
                  onChange={(e) => set({ ...fields, [k]: e.target.value })}
                >
                  <option value="">未填写</option>
                  {options.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <input
                  disabled={busy}
                  autoComplete="off"
                  value={text}
                  placeholder={String(spec.default ?? spec.type ?? "")}
                  onChange={(e) => set({ ...fields, [k]: e.target.value })}
                />
              )}
              <small>
                {file && workflowFileUploadsEnabled ? "将发送 Base64 原文件。" : ""}
                {String(spec.description ?? "")}
              </small>
            </label>
          );
        })}
        {!params.length && schema.additionalProperties === true && (
          <label>
            其他参数（可选 JSON）
            <input
              disabled={busy}
              value={fields.json ?? ""}
              onChange={(e) => set({ json: e.target.value })}
            />
          </label>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      <div>
        <button
          type="button"
          disabled={busy}
          className="primary"
          onClick={() => void test()}
        >
          执行验证
        </button>
      </div>
    </section>
  );
}
