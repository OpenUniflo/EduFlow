import type { JsonValue } from "../../domain/v2/types";
import type { ResultRow } from "./resultRows";

export const row = (v: unknown): v is ResultRow =>
  !!v && typeof v === "object" && !Array.isArray(v);
export function publicLink(v: unknown) {
  if (typeof v !== "string") return;
  try {
    const url = new URL(v);
    if (url.protocol === "https:" && !url.password && !url.username) return url;
  } catch {
    return;
  }
}

export function gridRows(matrix: string[][]) {
  const used = new Set<string>();
  const width = matrix.reduce((n, r) => Math.max(n, r.length), 0);
  const columns = Array.from({ length: width }, (_, i) => {
    const label = matrix[0]?.[i]?.trim() || "列 " + (i + 1);
    let name = label,
      n = 2;
    while (used.has(name)) name = label + " (" + n++ + ")";
    used.add(name);
    return name;
  });
  return {
    columns,
    rows: matrix
      .slice(1)
      .map((r) => Object.fromEntries(columns.map((k, i) => [k, r[i] ?? ""]))),
  };
}

export function unwrap(value: JsonValue): JsonValue {
  const list = row(value)
    ? (value.results ??
      value.items ??
      value.documents ??
      value.content ??
      value)
    : value;
  if (
    Array.isArray(list) &&
    list.length === 1 &&
    row(list[0]) &&
    list[0].type === "text" &&
    typeof list[0].text === "string" &&
    list[0].text.length <= 250000
  ) {
    try {
      return JSON.parse(list[0].text) as JsonValue;
    } catch {
      return list[0].text;
    }
  }
  return Array.isArray(list) ? list : value;
}
