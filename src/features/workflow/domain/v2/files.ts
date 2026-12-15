import type { JsonSchema,JsonValue } from "./types";

export type FileRef = {
  kind: "workflow-file";
  id: string;
  name: string;
  size: number;
  mime: string;
  sha256: string;
};
export const MiB = 1024 * 1024;
export function obj(value: unknown): JsonSchema {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonSchema) : {};
}
export function isRef(v: unknown): v is FileRef {
  const x = obj(v);
  return (
    x.kind === "workflow-file" &&
    typeof x.id === "string" &&
    typeof x.name === "string" &&
    typeof x.size === "number" &&
    typeof x.mime === "string" &&
    typeof x.sha256 === "string"
  );
}
export function refs(v: unknown): FileRef[] {
  if (isRef(v)) return [v];
  return v && typeof v === "object" ? Object.values(v).flatMap(refs) : [];
}
export function fileSchema(multiple = false): JsonSchema {
  const file = {
    type: "object",
    required: ["kind", "id", "name", "size", "mime", "sha256"],
    additionalProperties: false,
    properties: {
      kind: { const: "workflow-file" },
      id: { type: "string" },
      name: { type: "string" },
      size: { type: "integer", minimum: 1, maximum: 20 * MiB },
      mime: { type: "string" },
      sha256: { type: "string" },
    },
  };
  return {
    ...(multiple ? { type: "array", items: file, minItems: 1, maxItems: 10 } : file),
    "x-file": true,
    "x-size": 20,
  };
}
export function fileIssue(s: JsonSchema, v: unknown) {
  if ((s.type === "array") !== Array.isArray(v)) return "文件数量不符合字段类型";
  const list = s.type === "array" && Array.isArray(v) ? v : [v];
  if (!list.length || list.length > Math.min(10, Number(s.maxItems ?? 1))) return "文件数量不符合要求";
  const ext = String(s["x-extensions"] ?? "")
    .toLowerCase()
    .split(/[，,\s]+/)
    .map((x) => x.replace(/^\./, ""))
    .filter(Boolean);
  for (const f of list) {
    if (!isRef(f)) return "请先上传文件";
    if (f.size > Math.min(20, Number(s["x-size"] ?? 20)) * MiB) return "文件超过大小限制";
    if (ext.length && !ext.includes(f.name.split(".").pop()!.toLowerCase()))
      return "请选择 " + ext.join("、") + " 格式的文件";
  }
  return "";
}
export function fileLimit(input: unknown) {
  const files = refs(input);
  return files.length > 10 || files.reduce((n, f) => n + f.size, 0) > 50 * MiB
    ? "每次最多 10 份文件，合计不超过 50 MB"
    : "";
}
export function fileFields(schema: unknown) {
  return Object.entries(obj(obj(schema).properties))
    .filter(([, v]) => obj(v)["x-file"] === true)
    .map(([key, v]) => ({ key, schema: obj(v) }));
}
export const localFileUsed = { kind: "local-file-used" };
export const isLocalFileUsed = (value: unknown) => obj(value).kind === localFileUsed.kind && Object.keys(obj(value)).length === 1;
export const studentSlot = { kind: "student-upload" };
export const isSlot = (v: unknown) => obj(v).kind === "student-upload";
export const studentValue = { kind: "student-input" };
export const isValueSlot = (value:unknown) => obj(value).kind === "student-input";
export function caseSchema(schema: JsonSchema, value: unknown) {
  const properties = { ...obj(schema.properties) };
  for (const f of fileFields(schema)) if (isSlot(obj(value)[f.key])) properties[f.key] = { const: studentSlot };
  for(const [key,field] of Object.entries(properties)){
    if(isValueSlot(obj(value)[key]) && !obj(field)["x-file"] && ["string","integer","number","boolean"].includes(String(obj(field).type)) && obj(field).const===undefined)
      properties[key]={const:studentValue};
  }
  return { ...schema, properties };
}
export function uploadKeys(input: unknown) {
  return Object.keys(obj(input)).filter((key) => isSlot(obj(input)[key]) || isValueSlot(obj(input)[key]));
}
export function sameCaseInput(expected: unknown, actual: unknown, equal: (a: unknown, b: unknown) => boolean) {
  const keys = uploadKeys(expected);
  if (!keys.length) return equal(expected, actual);
  const fixed = { ...obj(actual) };
  for (const key of keys) {
    const v = fixed[key];
    if (isValueSlot(obj(expected)[key])) {
      if(!["boolean","string","number"].includes(typeof v) || (typeof v==="string" && !v.trim())) return false;
      fixed[key]=studentValue;
      continue;
    }
    if (!isLocalFileUsed(v) && !isRef(v) && !(Array.isArray(v) && v.length && v.every(isRef))) return false;
    fixed[key] = studentSlot;
  }
  return equal(expected, fixed);
}

// Unknown aliases require explicit confirmation of supported attachment formats.
export function attachmentIssue(model: string, files: FileRef[], capability?:JsonValue) {
  if (!files.length) return "";
  const name = model.toLowerCase().split("/").pop() ?? "";
  const multimodal =
    /^(gpt-4o|gpt-4\.1|gpt-5(?:\.\d+)?|o3|o4-mini|claude-(?:3-5|3-7|sonnet-4|opus-4|haiku-4)|gemini-(?:2\.0|2\.5|3))(?:$|-)/.test(
      name,
    ) && !/(audio|realtime|transcribe|tts|image|search|codex|o3-mini)/.test(name);
  if(capability==="images"&&files.some(f=>f.mime==="application/pdf"))return "此模型仅配置了图片能力，请切换支持 PDF 的模型。";
  if (!multimodal && capability!=="images" && capability!=="documents") return "未确认此模型支持原件。请核对模型的附件能力，或使用支持此格式的 MCP 或 API。";
  if (files.some((f) => !["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(f.mime)))
    return "模型附件仅支持图片或 PDF，请改用支持此格式的 MCP 或 API。";
  return fileLimit(files);
}

// Preserve schema declarations (including kind.const) while removing runtime values.
export function portableFiles<T>(data: T): T {
  return JSON.parse(JSON.stringify(data, (_key, value) => {
    if (value?.kind === "workflow-file" || (typeof Blob !== "undefined" && value instanceof Blob) ||
        value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return undefined;
    if (typeof value === "string" && /^(?:local:|blob:|data:[\w.+/-]+[;,])|\/storage\/v1\/object\/sign\/|[?&]X-Amz-Signature=/i.test(value))
      return undefined;
    return value;
  })) as T;
}
