export const formats: Record<string, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain", md: "text/markdown", csv: "text/csv", tsv: "text/tab-separated-values",
  json: "application/json", jsonl: "application/x-ndjson", png: "image/png",
  jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", pdf: "application/pdf",
};

export const localExtensions = Object.keys(formats);
export function supportedExtensions(requested: string) {
  if (!requested.trim()) return localExtensions;
  const allowed = requested.toLowerCase().split(/[，,\s]+/).map(x => x.replace(/^\./, ""));
  return localExtensions.filter(ext => allowed.includes(ext));
}
