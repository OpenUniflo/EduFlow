import { extname } from "node:path";
import { ApiError } from "./http.js";
import { MiB } from "../../src/features/workflow/domain/v2/files.js";

// An explicit preview opt-in must match both the Git branch and the actual storage project.
export function previewValidationOnly(env: NodeJS.ProcessEnv = process.env) {
  const ref = env.EDUFLOW_PREVIEW_FORMAT_ONLY_REF;
  if (!ref || !/^[a-z]{20}$/.test(ref)) return false;
  const url = "https://" + ref + ".supabase.co";
  return env.VERCEL_ENV === "preview" && env.VERCEL_GIT_COMMIT_REF === "prototype"
    && env.SUPABASE_URL === url && env.VITE_SUPABASE_URL === url;
}

function rejectFile(): never {
  throw new ApiError(422, "scan_error", "文件格式不支持、内容与扩展名不符或文件已加密。");
}

const textTypes = new Map([
  ["txt", "text/plain"], ["md", "text/markdown"], ["csv", "text/csv"], ["json", "application/json"],
]);
const imageTypes = new Map([
  ["jpg", "jpeg"], ["jpeg", "jpeg"], ["png", "png"], ["webp", "webp"],
]);

async function office(data: Buffer, ext: "docx" | "xlsx") {
  const { fromBufferPromise } = await import("yauzl");
  const main = ext === "docx" ? "word/document.xml" : "xl/workbook.xml";
  if (data.readUInt32LE(0) !== 0x04034b50) rejectFile();
  const zip = await fromBufferPromise(data, { strictFileNames: true });
  const seen = new Set<string>();
  let size = 0;
  try {
    if (zip.entryCount > 3000) rejectFile();
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName.toLowerCase();
      size += entry.uncompressedSize;
      if (entry.isEncrypted() || ![0, 8].includes(entry.compressionMethod)
        || size > 80 * MiB || seen.has(name) || seen.size >= 3000
        || /(?:vbaproject\.bin|[.](?:exe|dll|js|vbs|bat|cmd|ps1|msi|jar|html?|svg))$/i.test(name)
        || /\/(?:activex|embeddings)\//.test(name)) rejectFile();
      seen.add(name);
      if (name === main || name === "[content_types].xml") {
        const stream = await zip.openReadStreamPromise(entry);
        let prefix = "";
        for await (const chunk of stream) {
          if (prefix.length < 4096) prefix += chunk.toString("utf8", 0, 4096);
        }
        const root = name !== main ? "Types" : ext === "docx" ? "document" : "workbook";
        if (!new RegExp("<(?:[\\w.-]+:)?" + root + "[\\s/>]").test(prefix)) rejectFile();
      }
    }
    if (!seen.has(main) || !seen.has("[content_types].xml")) rejectFile();
  } finally {
    zip.close();
  }
  return "application/vnd.openxmlformats-officedocument." +
    (ext === "docx" ? "wordprocessingml.document" : "spreadsheetml.sheet");
}

async function inspect(data: Buffer, ext: string) {
  const textType = textTypes.get(ext);
  if (textType) {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    if (data.includes(0) || /^\s*(?:#!|%PDF-|MZ|PK\x03\x04)/i.test(text)
      || /<\s*(?:!doctype\s+html|html|script|svg|iframe|object|embed)\b/i.test(text)) rejectFile();
    if (ext === "json") JSON.parse(text);
    return textType;
  }
  const imageType = imageTypes.get(ext);
  if (imageType) {
    const signature = imageType === "png" ? "89504e470d0a1a0a" : imageType === "jpeg" ? "ffd8ff" : "52494646";
    if (!data.subarray(0, 8).toString("hex").startsWith(signature)) rejectFile();
    const { default: sharp } = await import("sharp");
    const image = sharp(data, { limitInputPixels: 24_000_000, failOn: "warning" });
    const meta = await image.metadata();
    if (meta.format !== imageType || (meta.pages ?? 1) !== 1) rejectFile();
    await image.resize(1, 1).toBuffer();
    return "image/" + imageType;
  }
  if (ext === "pdf") {
    if (!data.subarray(0, 5).equals(Buffer.from("%PDF-")) || !data.subarray(-1024).includes("%%EOF")) rejectFile();
    // Serverless functions need structural validation, not a canvas or a PDF renderer.
    const { PDFDocument, PDFDict, PDFArray, PDFName, PDFStream } = await import("pdf-lib");
    const pdf = await PDFDocument.load(data, { throwOnInvalidObject: true, updateMetadata: false });
    if (pdf.isEncrypted || !pdf.getPageCount()) rejectFile();
    const pending = pdf.context.enumerateIndirectObjects().map(([, value]) => value);
    const blocked = new Set(["JS", "JavaScript", "Launch", "EmbeddedFiles", "EmbeddedFile", "RichMedia", "XFA"]);
    while (pending.length) {
      const object = pending.pop();
      if (object instanceof PDFName && blocked.has(object.decodeText())) rejectFile();
      if (object instanceof PDFArray) {
        for (const item of object.asArray()) pending.push(item);
      }
      const dict = object instanceof PDFStream ? object.dict : object;
      if (dict instanceof PDFDict) {
        for (const [key, value] of dict.entries()) pending.push(key, value);
      }
    }
    return "application/pdf";
  }
  if (ext === "docx" || ext === "xlsx") return office(data, ext);
  return rejectFile();
}

// This checks formats only. Never use it as a fallback when the regular scanner fails.
export async function validatePreviewUpload(data: Buffer, name: string) {
  if (!data.length || data.length > 20 * MiB) rejectFile();
  try {
    return { mime: await inspect(data, extname(name).slice(1).toLowerCase()) };
  } catch {
    return rejectFile();
  }
}
