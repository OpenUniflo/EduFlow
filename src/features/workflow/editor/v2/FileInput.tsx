import { supportedExtensions } from "../../browser/localFormats";
import { deployment } from "@/shared/browser/deploymentFeatures";
import { useState, useRef } from "react";
import { FileText, UploadCloud, LockKeyhole } from "lucide-react";
import {
  type FileRef,
  obj,
  fileIssue,
  fileLimit,
  refs,
  MiB,
  isSlot,
  studentSlot,
  fileFields,
} from "../../domain/v2/files";
import type {
  JsonSchema,
  JsonValue,
  WorkflowNodeV2,
} from "../../domain/v2/types";
import {
  fileUrl,
  uploadFile,
  pinFiles,
} from "../../browser/workflowFiles";
import "./FileInput.css";

export function FileList({
  value,
  remove,
}: {
  value: unknown;
  remove?: (i: number) => void;
}) {
  const [loading, load] = useState("");
  const [error, fail] = useState("");
  async function open(file: FileRef) {
    fail("");
    load(file.name);
    try {
        const a = document.createElement("a");
        a.href = await fileUrl(file);
        a.download = file.name;
        a.click();
    } catch (e) {
      fail(e instanceof Error ? e.message : "文件暂不可用");
    } finally {
      load("");
    }
  }
  return (
    <>
      {refs(value).map((f, i) => (
        <div className="wf-file-row" key={f.id + i}>
          <FileText size={18} />
          <div>
            <b>{f.name}</b>
            <small>
              {Math.ceil(f.size / 1024)} KB · 版本 {f.sha256.slice(0, 8)} ·{" "}
              原件
            </small>
          </div>
          <div className="wf-file-actions">
            <button
              type="button"
              disabled={!!loading}
              onClick={() => void open(f)}
            >
              下载
            </button>
            {remove && (
              <button
                type="button"
                aria-label={"移除 " + f.name}
                onClick={() => {
                  remove(i);
                }}
              >
                移除
              </button>
            )}
          </div>
        </div>
      ))}
      {loading && <small role="status">正在读取 {loading}…</small>}
      {error && <small role="alert">{error}</small>}
    </>
  );
}
export function FileField({
  schema,
  value,
  title,
  change,
  teacher = false,
  required = false,
  invalid,
}: {
  schema: JsonSchema;
  value: unknown;
  title: string;
  change: (v: JsonValue | undefined) => void;
  teacher?: boolean;
  required?: boolean;
  invalid?: (s: string) => void;
}) {
  const [status, set] = useState(""),
    [error, fail] = useState(""),
    [drag, over] = useState(false);
  const retry = useRef<File[]>([]);
  const many = schema.type === "array",
    items = refs(value);
  const extensions = String(schema["x-extensions"] || "");
  async function upload(files: File[]) {
    if (status || !files.length) return;
    fail("");
    retry.current = files;
    const list = many ? [...items] : [];
    try {
      const mock = files.map((f) => ({
        kind: "workflow-file" as const,
        id: "",
        name: f.name,
        size: f.size,
        sha256: "",
        mime: f.type,
      }));
      const check = [...list, ...mock];
      const issue =
        (!many && files.length > 1 ? "请选择单个文件" : "") ||
        fileLimit(check) ||
        fileIssue(schema, many ? check : mock[0]);
      if (issue) throw Error(issue);
      invalid?.("请等待文件处理完成");
      for (const [index, file] of files.entries()) {
        if (!file.size) throw Error("文件内容为空");
        const ref = await uploadFile(file, (msg) =>
          set(index + 1 + " / " + files.length + " · " + msg),
        );
        if (teacher) await pinFiles(ref);
        list.push(ref);
      }
      change(many ? list : list[0]);
      retry.current = [];
    } catch (e) {
      fail(e instanceof Error ? e.message : "文件处理失败");
    } finally {
      set("");
      invalid?.("");
    }
  }
  const local = deployment.workflowFileMode === "local";
  const supported = local ? supportedExtensions(extensions) : [];
  const slot = isSlot(value);
  if (teacher && local) return <section className="wf-files"><b>{title}</b>
    <label><input type="checkbox" checked={slot} onChange={e=>change(e.target.checked ? studentSlot : undefined)}/>
    由学生在本机选择文件</label><small>提交后仅显示使用标记，教师复跑时需自备文件。</small></section>;
  return (
    <section className="wf-files">
      <div className="wf-file-heading">
        <b>
          {title}
          {required ? " · 必填" : ""}
        </b>
        {teacher && (
          <select
            disabled={!!status}
            aria-label={title + "来源"}
            value={slot ? "student" : "fixed"}
            onChange={(e) =>
              change(e.target.value === "student" ? studentSlot : undefined)
            }
          >
            <option value="fixed">教师指定</option>
            <option value="student">学生上传</option>
          </select>
        )}
      </div>
      {local && <small>仅保存在此浏览器，换设备后请重新选择。对外发送前需确认。</small>}
      {schema.description && <small>{String(schema.description)}</small>}
      {slot ? (
        <small>每位学生运行此案例前上传，提交后教师可查看原件。</small>
      ) : (
        <>
          <FileList
            value={value}
            remove={
              status
                ? undefined
                : (i) =>
                    change(
                      items.length <= 1
                        ? undefined
                        : items.filter((_, j) => i !== j),
                    )
            }
          />
          <label
            className={"wf-file-zone" + (drag ? " is-over" : "")}
            onDragOver={(e) => {
              e.preventDefault();
              over(true);
            }}
            onDragLeave={() => over(false)}
            onDrop={(e) => {
              e.preventDefault();
              over(false);
              void upload(Array.from(e.dataTransfer.files));
            }}
          >
            <UploadCloud size={20} />
            <span aria-live="polite">
              {status ||
                (items.length && !many ? "替换文件" : "选择文件或拖放到这里")}
            </span>
            <input
              type="file"
              accept={local && supported.length ? supported.map(x => "." + x).join(",") : undefined}
              aria-label={title + (local ? "选择本机文件" : "上传")}
              multiple={many}
              disabled={!!status}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                void upload(files);
              }}
            />
          </label>
        </>
      )}
      <small>
        {local ? supported.join("、") || "本机暂不支持此字段要求的格式" : extensions || "通过安全检查的文件"} · 每份 ≤{" "}
        {String(schema["x-size"] ?? 20)} MB
        {many ? " · 最多 " + String(schema.maxItems ?? 10) + " 份" : ""}
      </small>
      {error && (
        <div role="alert">
          {error}{" "}
          <button type="button" onClick={() => void upload(retry.current)}>
            重试
          </button>
        </div>
      )}
    </section>
  );
}
export function FileOptions({
  schema,
  change,
}: {
  schema: JsonSchema;
  change: (s: JsonSchema) => void;
}) {
  return (
    <div className="wf-files">
      <label>
        格式（留空不限）
        <input
          placeholder="pdf, docx, csv"
          value={String(schema["x-extensions"] ?? "")}
          onChange={(e) =>
            change({ ...schema, "x-extensions": e.target.value })
          }
        />
      </label>
      <label>
        单文件上限（MB）
        <input
          type="number"
          min="1"
          max="20"
          value={Number(schema["x-size"] ?? 20)}
          onChange={(e) =>
            change({
              ...schema,
              "x-size": Math.max(1, Math.min(20, Number(e.target.value))),
            })
          }
        />
      </label>
      {schema.type === "array" && (
        <label>
          最多份数
          <input
            type="number"
            min="1"
            max="10"
            value={Number(schema.maxItems ?? 10)}
            onChange={(e) =>
              change({
                ...schema,
                maxItems: Math.max(
                  1,
                  Math.min(10, Math.floor(Number(e.target.value))),
                ),
              })
            }
          />
        </label>
      )}
      <label>
        填写说明
        <input
          value={String(schema.description ?? "")}
          onChange={(e) => change({ ...schema, description: e.target.value })}
        />
      </label>
    </div>
  );
}
export function FilePanel({
  node,
  schema,
  update,
}: {
  node: WorkflowNodeV2;
  schema: JsonSchema;
  update: (n: WorkflowNodeV2) => void;
}) {
  const config = node.config;
  const key = "attachments",
    binding = node.inputs[key];
  return (
    <div className="wf-files">
      <label>
        模型附件（可选）
        <select
          value={binding?.source === "input" ? binding.pointer : ""}
          onChange={(e) => {
            const inputs = { ...node.inputs };
            if (!e.target.value) delete inputs[key];
            else
              inputs[key] = {
                source: "input",
                pointer: e.target.value,
                onMissing: { mode: "error" },
              };
            update({ ...node, inputs });
          }}
        >
          <option value="">不发送原件</option>
          {fileFields(schema).map((f) => (
            <option
              key={f.key}
              value={"/" + f.key.replace(/~/g, "~0").replace(/\//g, "~1")}
            >
              {String(f.schema.title || f.key)}
            </option>
          ))}
        </select>
      </label>
      {binding && (
        <label>模型附件能力
          <select aria-label="模型附件能力" value={String(config.attachmentCapability??"")} onChange={e=>update({...node,config:{...config,attachmentCapability:e.target.value}})}>
            <option value="">自动识别常用模型</option><option value="images">已确认模型支持图片</option><option value="documents">已确认模型支持图片和 PDF</option>
          </select>
          <small>请按服务商实际支持的格式选择。测试会将原件发送给该模型。</small>
        </label>
      )}
        <small>
          <LockKeyhole size={13} />{" "}
          运行前统一确认，实际支持的格式取决于所选模型和服务商。
        </small>
    </div>
  );
}

export function FileMapping({
  node,
  schema,
  params,
  adapter,
  update,
}: {
  node: WorkflowNodeV2;
  schema: JsonSchema;
  params: JsonSchema;
  adapter?: string;
  update: (n: WorkflowNodeV2) => void;
}) {
  const [key, pick] = useState("");
  const fields = fileFields(schema).filter((f) => f.schema.type !== "array");
  const modes = obj(node.config.fileModes),
    script = node.type === "core.function";
  const names = Array.from(
    new Set([
      ...Object.keys(obj(params.properties)),
      ...Object.keys(node.inputs),
      ...Object.keys(modes),
    ]),
  );
  if (!fields.length && !Object.keys(modes).length) return null;
  const paths = fields.map((f) => ({
    pointer: "/" + f.key.replace(/~/g, "~0").replace(/\//g, "~1"),
    name: String(f.schema.title || f.key),
  }));
  const name = key.trim();
  function change(k: string, path: string, mode: string) {
    const inputs = { ...node.inputs },
      fileModes = { ...modes };
    if (path)
      inputs[k] = {
        source: "input",
        pointer: path,
        onMissing: { mode: "error" },
      };
    else delete inputs[k];
    if (path && mode) fileModes[k] = mode;
    else delete fileModes[k];
    update({ ...node, inputs, config: { ...node.config, fileModes } });
  }
  return (
    <details className="wf-files" open={Object.keys(modes).length>0||fields.length===1}>
      <summary>{script ? "直接读取入口文件" : "向工具传递文件"}</summary>
      <small>
        {script
          ? "每次合计最多读取 1 MiB。文本按 UTF-8 解码，二进制使用 Uint8Array。"
          : "根据接口契约选择参数。运行前统一核对接收方与发送内容。"}
      </small>
      {names.map((k) => {
        const binding = node.inputs[k],
          path =
            binding?.source === "input" &&
            paths.some((p) => p.pointer === binding.pointer)
              ? binding.pointer
              : "";
        return (
          <div key={k} className="wf-file-heading">
            <label>
              {k}
              <select
                aria-label={k + " 文件来源"}
                value={path}
                onChange={(ev) =>
                  change(k, ev.target.value, String(modes[k] || "text"))
                }
              >
                <option value="">使用普通参数</option>
                {paths.map((p) => (
                  <option key={p.pointer} value={p.pointer}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {path && (
              <label>
                {script ? "读取方式" : "发送方式"}
                <select
                  aria-label={k + " 文件方式"}
                  value={String(modes[k] ?? "")}
                  onChange={(ev) => change(k, path, ev.target.value)}
                >
                  <option value="">文件信息</option>
                  <option value="text">UTF-8 文本</option>
                  {script ? (
                    <option value="binary">二进制</option>
                  ) : (
                    <option value="base64">Base64</option>
                  )}
                  {!script && adapter === "http" && (
                    <option value="upload">上传原件 · multipart</option>
                  )}
                </select>
              </label>
            )}
            {!path && modes[k] && (
              <button
                type="button"
                onClick={() => {
                  const next = { ...modes };
                  delete next[k];
                  update({
                    ...node,
                    config: { ...node.config, fileModes: next },
                  });
                }}
              >
                解除文件读取
              </button>
            )}
          </div>
        );
      })}
      {(script ||
        adapter === "http" ||
        params.additionalProperties === true) && (
        <div className="wf-file-heading">
          <input
            placeholder="文件参数名"
            aria-label="文件参数名"
            value={key}
            onChange={(ev) => pick(ev.target.value)}
          />
          <button
            type="button"
            disabled={
              !paths.length ||
              !name ||
              name in node.inputs ||
              names.includes(name)
            }
            onClick={() => {
              change(name, paths[0].pointer, "text");
              pick("");
            }}
          >
            绑定文件
          </button>
        </div>
      )}
      {script && (
        <small>
          例如读取文本参数 log，使用 input.log.split("\n") 分行处理。
        </small>
      )}
    </details>
  );
}
