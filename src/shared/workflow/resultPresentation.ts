export type ResultPresentation =
  | { mode: "text"; field: string }
  | { mode: "fields"; fields: string[] }
  | { mode: "status" };

export function parseResultPresentation(value: unknown): ResultPresentation | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (record.mode === "status" && keys.length === 1) return { mode: "status" };
  if (record.mode === "text" && keys.length === 2 && typeof record.field === "string" && record.field) {
    return { mode: "text", field: record.field };
  }
  if (record.mode === "fields" && keys.length === 2 && Array.isArray(record.fields)
      && record.fields.length > 0 && record.fields.every(field => typeof field === "string" && field)
      && new Set(record.fields).size === record.fields.length) {
    return { mode: "fields", fields: record.fields };
  }
  return undefined;
}
