import { supabaseClient } from "@/shared/api/supabaseClient";
import { compactAccountCollection, readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import { isRef, MiB, type FileRef } from "../domain/v2/files";

const collection = "workflow-file-blobs";
type Files = Record<string, { ref: FileRef; blob: Blob; saved: number }>;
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
  const item = { ref, blob: new Blob([bytes], { type: ref.mime }), saved: Date.now() };
  try { await updateAccountData<Files>(id, collection, files => ({ ...files, [ref.id]: item })); }
  catch { throw Error("无法保存到本机，请检查浏览器存储权限或清理空间后重试。"); }
  await account(id);
  return ref;
}

export async function readLocalFile(ref: FileRef) {
  const owner = await account();
  const item = (await readAccountData<Files>(owner, collection))?.[ref.id];
  if (!item || item.blob.size !== ref.size || item.ref.name !== ref.name || item.ref.mime !== ref.mime ||
      item.ref.sha256 !== ref.sha256 || await digest(await item.blob.arrayBuffer()) !== ref.sha256)
    throw Error("本机未找到匹配文件，请在当前账号下重新选择文件。");
  await account(owner);
  return item.blob;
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
