import { stateFieldConsumers } from "../../domain/v2/dataFlow";
import {
  pruneOrphanStateFields,
  withDefaultNodeOutput,
} from "../../domain/v2/stateAuthoring";
import { useState } from "react";
import { createNodeV2 } from "../../domain/v2/factory";
import { obj, fileFields } from "../../domain/v2/files";
import { nodeAuthoring } from "../../domain/v2/authoring";
import type {
  Binding,
  JsonValue,
  WorkflowDefinitionV2,
  WorkflowNodeV2,
  WorkflowTool,
} from "../../domain/v2/types";
import { WorkflowDialog } from "./WorkflowDialog";
import "./processorChange.css";

const pathOf = (key: string) =>
  "/" + key.replace(/~/g, "~0").split("/").join("~1");
type Props = {
  graph: WorkflowDefinitionV2;
  source: WorkflowNodeV2;
  tools: WorkflowTool[];
  initial?: string;
  close: () => void;
  create: (section: "apis" | "mcp") => void;
  apply: (graph: WorkflowDefinitionV2) => void;
};
export function ProcessorChange({
  graph,
  source,
  tools,
  initial,
  close,
  create,
  apply,
}: Props) {
  const files = fileFields(graph.inputSchema);
  const [target, select] = useState(initial ?? "");
  const tool = tools.find((t) => t.ref === target);
  const old = tools.find((t) => t.ref === source.config.toolRef);
  const model = target === "model";
  const existing = Object.entries(source.inputs).find(
    ([name, v]) =>
      v.source === "input" &&
      (name === "file" ||
        name === "attachments" ||
        obj(source.config.fileModes)[name]),
  );
  const [file, pickFile] = useState(
    existing?.[1].source === "input"
      ? existing[1].pointer
      : files.length === 1
        ? pathOf(files[0].key)
        : "",
  );
  const [args, setArgs] = useState<Record<string, string>>({});
  const [outputs, setOutputs] = useState<Record<string, string>>({});
  const [mode, setMode] = useState("");
  const [fileKey, setFileKey] = useState("");
  const keys = Object.keys(obj(tool?.inputSchema.properties));
  const free = tool?.adapter === "http" && !keys.length;
  const required = Array.isArray(tool?.inputSchema.required)
    ? tool.inputSchema.required.map(String)
    : [];
  const previous = obj(old?.inputSchema.properties);
  const fields = obj(graph.state.schema.properties);
  const params = obj(tool?.inputSchema.properties);
  const compatible = (k: string) =>
    !previous[k] ||
    !params[k] ||
    !obj(previous[k]).type ||
    !obj(params[k]).type ||
    JSON.stringify(obj(previous[k]).type) ===
      JSON.stringify(obj(params[k]).type);
  let duplicate = false;
  const bindings: Record<string, Binding> = {};
  const modes: Record<string, JsonValue> = {};
  const lost: string[] = [];
  if (tool)
    for (const [name, value] of Object.entries(source.inputs)) {
      // An explicit file destination replaces the original transport, even for schema-less APIs.
      if (fileKey && name === existing?.[0]) continue;
      const dest =
        args[name] ??
        (((free && !obj(source.config.fileModes)[name] && name !== existing?.[0]) || keys.includes(name)) &&
        compatible(name) &&
        source.type === "core.tool"
          ? name
          : "");
      if (dest && dest !== fileKey) {
        if (Object.prototype.hasOwnProperty.call(bindings, dest)) duplicate = true;
        bindings[dest] = value;
        const prior = obj(source.config.fileModes)[name];
        if (prior) modes[dest] = prior;
      } else lost.push(name);
    }
  const fileBinding: Binding = {
    source: "input",
    pointer: file,
    onMissing: { mode: "error" },
  };
  if (file && fileKey && tool) {
    bindings[fileKey] = fileBinding;
    modes[fileKey] = mode || "base64";
  }
  const placeholder = Object.keys(source.writes)[0];
  const useDefault =
    model &&
    !source.config.toolRef &&
    source.type === "core.tool" &&
    Object.keys(source.writes).length === 1 &&
    /^result(_[0-9]+)?$/.test(placeholder) &&
    source.writes[placeholder] === "/result" &&
    !stateFieldConsumers(graph).has(placeholder);
  const original = useDefault ? {} : source.writes;
  const writes: Record<string, string> = {};
  const empty: Record<string, JsonValue> = {};
  for (const [k, pointer] of Object.entries(original)) {
    const value =
      outputs[k] ??
      (model
          ? "/text"
          : source.type === "core.tool"
            ? pointer
            : "/result");
    if (value) writes[k] = value;
    else if (["array", "string"].includes(String(obj(fields[k]).type)))
      empty[pathOf(k)] = obj(fields[k]).type === "array" ? [] : "";
  }
  const downstream = new Set([source.id]);
  for (const id of downstream)
    for (const edge of graph.transitions)
      if (edge.from === id) downstream.add(edge.to);
  const affected = graph.nodes.filter(
    (other) =>
      other.id !== source.id &&
      downstream.has(other.id) &&
      Object.values(other.inputs).some(
        (b) =>
          b.source === "state" &&
          Object.prototype.hasOwnProperty.call(empty, b.pointer) &&
          b.onMissing.mode === "error",
      ),
  );
  function confirm() {
    if (!tool && !model) return;
    const n = createNodeV2(
      model ? "core.llm" : "core.tool",
      source.id,
    );
    n.label =
      source.label === "工具" ||
      source.label === "模型"
        ? model
            ? "模型"
            : tool!.name
        : source.label;
    n.writes = writes;
    if (tool) {
      n.config = {
        ...n.config,
        toolRef: tool.ref,
        contractDigest: tool.contractDigest,
        fileModes: modes,
      };
      n.inputs = bindings;
    } else {
      n.inputs = file ? { attachments: fileBinding } : {};
      n.config.prompt = {
        system: [],
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "请逐行提取附件中的文字，保留数字、日期和原始格式。只返回提取内容。",
              },
            ],
          },
        ],
      };
    }
    const settings = nodeAuthoring(source);
    if (settings.failureOutlet)
      n.config.authoring = {
        failureOutlet: true,
        ...(settings.failureCodeField
          ? { failureCodeField: settings.failureCodeField }
          : {}),
      };
    const clean = useDefault
      ? pruneOrphanStateFields(
          {
            ...graph,
            nodes: graph.nodes.map((node) => (node.id === n.id ? n : node)),
          },
          [placeholder],
        )
      : graph;
    const next = !Object.keys(original).length
      ? withDefaultNodeOutput(clean, n, tool)
      : { definition: graph, node: n };
    apply({
      ...next.definition,
      nodes: next.definition.nodes.map((other) => {
        if (other.id === n.id) return next.node;
        if (!affected.includes(other)) return other;
        const inputs = { ...other.inputs };
        for (const [k, b] of Object.entries(inputs))
          if (
            b.source === "state" &&
            Object.prototype.hasOwnProperty.call(empty, b.pointer) &&
            b.onMissing.mode === "error"
          ) {
            inputs[k] = {
              ...b,
              onMissing: { mode: "default", value: empty[b.pointer] },
            };
          }
        return { ...other, inputs };
      }),
    });
  }
  return (
    <WorkflowDialog
      className="wf-transfer"
      title="更换处理方式"
      onClose={close}
    >
      <div className="wt-content wf-change">
        <p>{source.label} · 保留位置和连线，确认前不会修改画布。</p>
        <label>
          使用方式
          <select
            value={target}
            onChange={(e) => {
              select(e.target.value);
              setOutputs({});
              setArgs({});
              setFileKey("");
              setMode("");
            }}
          >
            <option value="">选择工具或模型</option>
            {source.type !== "core.llm" && (
              <option value="model">多模态模型 · 读取原件</option>
            )}
            {tools
              .filter((t) => t.available !== false)
              .map((t) => (
                <option key={t.ref} value={t.ref}>
                  {t.adapter === "http" ? "API" : "MCP"} ·{" "}
                  {t.group && t.group !== t.name ? t.group + " · " : ""}
                  {t.name}
                </option>
              ))}
          </select>
        </label>
        <div className="wf-insertion-actions">
          <button onClick={() => create("mcp")}>连接其他 MCP 服务</button>
          <button onClick={() => create("apis")}>新建 API</button>
        </div>
        {target && (
          <>
            {model && <p>确认后请选择支持附件的模型，并核对提取提示词。</p>}
            {files.length > 0 && (
              <label>
                入口文件
                <select value={file} onChange={(e) => pickFile(e.target.value)}>
                  <option value="">稍后绑定</option>
                  {files.map((f) => (
                    <option key={f.key} value={pathOf(f.key)}>
                      {String(f.schema.title || f.key)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {file && tool && (
              <>
                <label>
                  发送到哪个文件参数
                  {free ? (
                    <input
                      value={fileKey}
                      onChange={(e) => setFileKey(e.target.value)}
                      placeholder="例如 file"
                    />
                  ) : (
                    <select
                      value={fileKey}
                      onChange={(e) => setFileKey(e.target.value)}
                    >
                      <option value="">不额外发送原件</option>
                      {keys.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  )}
                </label>
                {fileKey && (
                  <label>
                    发送格式
                    <select
                      value={mode || "base64"}
                      onChange={(e) => setMode(e.target.value)}
                    >
                      <option value="base64">Base64 原件</option>
                      <option value="text">UTF-8 正文</option>
                      {free && (
                        <option value="upload">原件上传 · multipart</option>
                      )}
                    </select>
                  </label>
                )}
              </>
            )}
            {tool &&
              Object.keys(source.inputs)
                .filter((k) => k !== existing?.[0] || !fileKey)
                .map((k) => (
                  <label key={k}>
                    原参数 {k}
                    {!compatible(k) ? " · 类型变化，请重新绑定" : ""}
                    <select
                      value={args[k] ?? (bindings[k] && compatible(k) ? k : "")}
                      onChange={(e) =>
                        setArgs({ ...args, [k]: e.target.value })
                      }
                    >
                      <option value="">不沿用</option>
                      {(free ? Object.keys(source.inputs) : keys)
                        .filter((key) => key !== fileKey)
                        .map((key) => (
                          <option key={key}>{key}</option>
                        ))}
                    </select>
                  </label>
                ))}
            {tool && required.filter((k) => !bindings[k]).length > 0 && (
              <p className="wt-risk">
                更换后需填写 {required.filter((k) => !bindings[k]).join("、")}
              </p>
            )}
            {duplicate && (
              <p role="alert">多个原参数指向了同一项，请分别选择。</p>
            )}
            {Object.keys(original).length > 0 && <strong>核对下游字段</strong>}
            {Object.keys(original).map((k) => (
              <label key={k}>
                写入 {k} ·{" "}
                {String(
                  obj(fields[k]).title ?? obj(fields[k]).type ?? "任意类型",
                )}
                <input
                  aria-label={"写入 " + k}
                  value={writes[k] ?? ""}
                  onChange={(e) =>
                    setOutputs({ ...outputs, [k]: e.target.value })
                  }
                  placeholder="留空时下游使用空值"
                />
                {["string", "array"].includes(String(obj(fields[k]).type)) && (
                  <button
                    type="button"
                    onClick={() => setOutputs({ ...outputs, [k]: "" })}
                  >
                    不写入，直接引用缺值时使用
                    {obj(fields[k]).type === "array" ? "空列表" : "空文本"}
                  </button>
                )}
              </label>
            ))}
            {tool && (
              <small>
                填写返回路径，例如 /result/content。需与新工具实际结果一致。
              </small>
            )}
            {affected.length > 0 && (
              <p className="wt-risk">
                以下步骤引用停写字段时将使用空值 ·{" "}
                {affected.map((n) => n.label).join("、")}
              </p>
            )}
            {(lost.length > 0 || source.type !== "core.tool" || !tool) && (
              <p className="wt-risk">
                确认后替换原处理配置
                {lost.length ? "，不沿用 " + lost.join("、") : ""}
                。可在画布撤销。
              </p>
            )}
          </>
        )}
      </div>
      <footer>
        <button onClick={close}>取消</button>
        <button
          className="primary"
          disabled={
            !target ||
            duplicate ||
            Object.values(writes).some((path) => !path.startsWith("/")) ||
            (!!tool && !!fileKey && !file)
          }
          onClick={confirm}
        >
          确认更换
        </button>
      </footer>
    </WorkflowDialog>
  );
}
