import { fileLimit, isRef, MiB, refs, type FileRef } from "../domain/v2/files";
import type { JsonSchema, JsonValue } from "../domain/v2/types";
import { pinFiles, fileUrl } from "./workflowFiles";
import type {
  BrowserToolConnection,
  BrowserToolRequest,
} from "./browserToolTypes";

async function read(ref: FileRef, signal: AbortSignal) {
  await pinFiles(ref, signal);
  const r = await fetch(await fileUrl(ref, signal), {
    credentials: "omit",
    signal,
    redirect: "error",
  });
  if (!r.ok) throw Error("无法读取原文件，请检查权限。");
  const buf = await r.arrayBuffer();
  if (buf.byteLength !== ref.size) throw Error("文件长度不匹配，请重新选择。");
  return buf;
}
function decode(buf: ArrayBuffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    throw Error("无法按 UTF-8 读取，请改用二进制或更换外部工具。");
  }
}
function base64(buf: ArrayBuffer) {
  const bytes = new Uint8Array(buf);
  let raw = "";
  for (let i = 0; i < bytes.length; i += 8192)
    raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}
export async function scriptArguments(fields: JsonSchema, signal: AbortSignal) {
  const files = refs(fields);
  if (!files.length || files.reduce((sum, f) => sum + f.size, 0) > MiB)
    throw Error("函数每次最多读取 1 MiB，请拆分文件或使用外部工具。");
  const result: Record<string, string | ArrayBuffer> = Object.create(null);
  for (const [key, entry] of Object.entries(fields)) {
    const file = refs(entry)[0];
    if (!file || !entry || typeof entry !== "object" || Array.isArray(entry))
      throw Error("请选择一个有效的入口文件。");
    const bytes = await read(file, signal);
    result[key] = entry.mode === "binary" ? bytes : decode(bytes);
  }
  return result;
}

export async function toolArguments(
  entry: BrowserToolConnection,
  request: BrowserToolRequest,
  signal: AbortSignal,
  covered = false,
) {
  const input = { ...request.input },
    parts = new Map<string, { name: string; blob: Blob }>();
  const files = refs(input),
    context = request.contextFiles ?? [];
  const modes = request.fileModes ?? {};
  const issue = fileLimit(input);
  if (issue) throw Error(issue);
  const lines: string[] = [];
  for (const [name, mode] of Object.entries(modes)) {
    const selected = input[name];
    if (!isRef(selected)) throw Error("请为参数 " + name + " 绑定单个文件。");
    if (!["text", "base64", "upload"].includes(String(mode)))
      throw Error("不支持此文件传递方式。");
    if (
      mode === "upload" &&
      (entry.kind !== "http" || entry.transport !== "direct")
    )
      throw Error("文件上传需要直连 HTTP 接口，或改用 Base64。");
    lines.push(
      name +
        " · " +
        selected.name +
        " · " +
        (mode === "upload"
          ? "原文件上传"
          : mode === "text"
            ? "UTF-8 全文"
            : "Base64 原文件"),
    );
  }
  if (files.length || context.length) {
    if (entry.kind === "http" && entry.method === "GET")
      throw Error("文件相关数据请使用带请求体的接口。");
    const listed = Array.from(
      new Set([...context, ...files].map((f) => f.name)),
    ).join("、");
    const target = new URL(entry.url);
    if (
      !covered && !window.confirm(
        [
          "本次调用将发送到 " + target.origin,
          "工具 · " + entry.title,
          "涉及文件 · " + listed,
          ...lines,
          "参数 · " + Object.keys(input).join("、"),
          "未指定原件传递的参数仅发送绑定值，可能包含解析内容。确认发送？",
        ].join("\n"),
      )
    )
      throw Error("已取消发送。");
  }
  for (const [name, mode] of Object.entries(modes)) {
    const ref = input[name] as FileRef;
    const bytes = await read(ref, signal);
    if (mode === "upload") {
      parts.set(name, {
        name: ref.name,
        blob: new Blob([bytes], { type: ref.mime }),
      });
      input[name] = ref.name;
    } else input[name] = mode === "text" ? decode(bytes) : base64(bytes);
  }
  let body: FormData | undefined;
  if (parts.size) {
    body = new FormData();
    for (const [key, value] of Object.entries(input)) {
      const part = parts.get(key);
      if (part) body.append(key, part.blob, part.name);
      else
        body.append(
          key,
          typeof value === "string"
            ? value
            : JSON.stringify(value as JsonValue),
        );
    }
  }
  return { input, body };
}
