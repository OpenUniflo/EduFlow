import type { JsonSchema, JsonValue } from "../domain/v2/types";
import { assertSubmissionSafe } from "@/shared/learning/submissionPrivacy";
import { supabaseClient } from "@/shared/api/supabaseClient";
import { compactAccountCollection, readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import { fileFields, fileIssue, obj, refs, isRef, MiB, type FileRef } from "../domain/v2/files";

const collection = "workflow-file-blobs";
type StoredFile = { ref: FileRef; saved: number } & ({ bytes: Uint8Array } | { blob: Blob });
type Files = Record<string, StoredFile>;

function storageError(error: unknown) {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  if (name === "QuotaExceededError") return Error("本机存储空间不足，请清理空间后重试。");
  if (name === "SecurityError" || name === "NotAllowedError") return Error("浏览器禁止本机存储，请检查网站存储权限。");
  return Error("无法访问本机文件存储，请检查浏览器设置后重试。");
}
const formats: Record<string, string> = {
  txt: "text/plain", md: "text/markdown", csv: "text/csv", tsv: "text/tab-separated-values",
  json: "application/json", jsonl: "application/x-ndjson", png: "image/png",
  jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", pdf: "application/pdf",
};
async function account(expected?: string) {
  const { data } = await supabaseClient.auth.getSession();
  const id = data.session?.user.id;
  if (!id || (expected && expected !== id)) throw Error("账号已变更，请重新登录后选择文件。");
  return id;
}

async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

export function validateFile(name: string, bytes: ArrayBuffer) {
  if (!bytes.byteLength || bytes.byteLength > 20 * MiB || name.length > 240 || /[\/\\\x00-\x1f\u202e]/u.test(name))
    throw Error("文件名或大小无效，单个文件须大于 0 且不超过 20 MB。");
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (!name.includes(".") || !Object.prototype.hasOwnProperty.call(formats, ext)) throw Error("不支持此格式，请选择文本、表格、JSON、图片或 PDF。");
  const mime = formats[ext];
  const head = String.fromCharCode(...new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength)));
  const signatures: Record<string, boolean> = {
    "application/pdf": head.startsWith("%PDF-"),
    "image/png": head.startsWith("\x89PNG\r\n\x1a\n"),
    "image/jpeg": head.startsWith("\xff\xd8\xff"),
    "image/webp": head.startsWith("RIFF") && head.slice(8) === "WEBP",
  };
  if (mime in signatures) {
    if (!signatures[mime]) throw Error("文件内容与扩展名不符，请重新选择。");
  } else {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (text.includes("\0")) throw Error();
      if (ext === "json") JSON.parse(text);
      if (ext === "jsonl") text.split(/\r?\n/).filter(Boolean).forEach(line => JSON.parse(line));
    } catch { throw Error("请检查文件格式和 UTF-8 编码。"); }
  }
  return mime;
}

export async function saveLocalFile(file: File): Promise<FileRef> {
  const id = await account();
  if (file.size > 20 * MiB) throw Error("单个文件不能超过 20 MB。");
  const bytes = await file.arrayBuffer();
  const ref: FileRef = { kind: "workflow-file", id: "local:" + crypto.randomUUID(), name: file.name,
    size: file.size, mime: validateFile(file.name, bytes), sha256: await digest(bytes) };
  await account(id);
  // WebKit ephemeral IndexedDB rejects Blob values but supports typed arrays.
  const item = { ref, bytes: new Uint8Array(bytes), saved: Date.now() };
  try { await updateAccountData<Files>(id, collection, files => ({ ...files, [ref.id]: item })); }
  catch (error) { throw storageError(error); }
  await account(id);
  return ref;
}

export async function readLocalFile(ref: FileRef) {
  const owner = await account();
  const files = await readAccountData<Files>(owner, collection).catch(error => { throw storageError(error); });
  const item = Object.prototype.hasOwnProperty.call(files ?? {}, ref.id) ? files?.[ref.id] : undefined;
  if (!item) throw Error("本机未找到匹配文件，请在当前账号下重新选择文件。");
  const corrupt = () => Error("本机文件损坏或与记录不符，请重新选择文件。");
  if (item.ref?.id !== ref.id || item.ref.name !== ref.name || item.ref.mime !== ref.mime ||
      item.ref.size !== ref.size || item.ref.sha256 !== ref.sha256 || ref.size > 20 * MiB) throw corrupt();
  let buffer: ArrayBuffer;
  if ("bytes" in item && item.bytes instanceof Uint8Array && item.bytes.byteLength === ref.size) {
    buffer = item.bytes.slice().buffer;
  } else if ("blob" in item && item.blob instanceof Blob && item.blob.size === ref.size) {
    buffer = await item.blob.arrayBuffer().catch(() => { throw corrupt(); });
  } else throw corrupt();
  if (await digest(buffer) !== ref.sha256) throw corrupt();
  await account(owner);
  return new Blob([buffer], { type: ref.mime });
}

export async function manageFiles(owner: string, remove?: string) {
  await account(owner);
  const used = new Set<string>();
  const visited = new WeakSet<object>();
  function visit(value: unknown) {
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    if (isRef(value)) used.add(value.id);
    else if (!(value instanceof Blob || value instanceof ArrayBuffer || ArrayBuffer.isView(value))) Object.values(value).forEach(visit);
  }
  const files = remove === "unused"
    ? await compactAccountCollection<Files>(owner, collection, visit, items => Object.fromEntries(
        Object.entries(items ?? {}).filter(([key, item]) => used.has(key) || Date.now() - item.saved < 3600000)))
    : remove ? await updateAccountData<Files>(owner, collection, items => {
        const next = { ...items };
        delete next[remove];
        return next;
      }) : await readAccountData<Files>(owner, collection);
  await account(owner);
  return Object.values(files ?? {}).map(item => item.ref);
}

/** A model or script can echo the entire input as its output. Block that copy too. */
export async function checkFileCopies(input: unknown, value: unknown) {
  assertSubmissionSafe(value);
  const serialized = JSON.stringify(value);
  for (const ref of refs(input)) {
    if (!ref.id.startsWith("local:")) throw Error("请重新选择本机文件后运行。");
    const file = await readLocalFile(ref);
    if (ref.size > 1024 * 1024) continue;
    const text = await file.text();
    const raw = new Uint8Array(await file.arrayBuffer());
    let bytes = "";
    for (let i=0; i<raw.length; i+=8192) bytes += String.fromCharCode(...raw.subarray(i,i+8192));
    const encoded = btoa(bytes);
    const contains = (item: unknown): boolean => {
      if (typeof item === "string") return item === text || item === encoded ||
        (text.trim().length >= 8 && item.includes(text.trim())) || (encoded.length >= 12 && item.includes(encoded));
      return !!item && typeof item === "object" && Object.values(item).some(contains);
    };
    if (serialized.includes(ref.id) || contains(value)) throw Error("结果包含文件原件或本机引用。请仅输出需要提交的分析结果。");
  }
}

// Store references only. Free-form text, credentials and derived values stay out of the draft.
export async function saveFileSelection(scope: string, schema: JsonSchema, input: JsonValue) {
  const fields = fileFields(schema);
  if (!fields.length) return;
  const owner = await account();
  const selection: JsonSchema = {};
  for (const field of fields) {
    const value = obj(input)[field.key];
    if (value && !fileIssue(field.schema, value) && refs(value).every(file => file.id.startsWith("local:")))
      selection[field.key] = value;
  }
  await updateAccountData(owner, "workflow-selection:" + scope, () => selection);
}

export async function loadFileSelection(scope: string, schema: JsonSchema) {
  const fields = fileFields(schema);
  const selection: JsonSchema = {};
  if (!fields.length) return selection;
  const owner = await account();
  const saved = await readAccountData<JsonSchema>(owner, "workflow-selection:" + scope);
  for (const field of fields) {
    const value = saved?.[field.key];
    if (!value || fileIssue(field.schema, value)) continue;
    for (const ref of refs(value)) await readLocalFile(ref);
    selection[field.key] = value;
  }
  await account(owner);
  return selection;
}
