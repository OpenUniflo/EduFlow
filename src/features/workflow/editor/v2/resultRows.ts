import type { JsonValue } from "../../domain/v2/types";

export type ResultRow = Record<string, JsonValue>;
export type Order = { column: string; descending: boolean };
const collator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});
export function cell(row: ResultRow, key: string) {
  return Object.prototype.hasOwnProperty.call(row, key) ? row[key] : undefined;
}
// JSON object insertion order is lost on a round trip through jsonb.
// Measure the unfiltered rows so changing pages or filtering never moves columns.
export function columnWidth(rows: ResultRow[], key: string) {
  const len = Math.max(
    key.length,
    ...rows.slice(0, 100).map((r) => {
      const value = cell(r, key);
      return cellText(value).length;
    }),
  );
  return len <= 6 ? 108 : len <= 15 ? 158 : len <= 32 ? 212 : 320;
}

export function tableColumns(rows: ResultRow[]) {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  // Group short labels first, then longer text from widest to narrowest.
  const columns = keys.map((key) => {
    const width = columnWidth(rows, key);
    return { key, group: width <= 158 ? 0 : width === 320 ? 1 : 2 };
  });
  return columns
    .sort(
      (a, b) =>
        a.group - b.group ||
        collator.compare(a.key, b.key) ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    )
    .map((column) => column.key);
}

export function cellText(value: JsonValue | undefined) {
  return value !== null && typeof value === "object"
    ? JSON.stringify(value)
    : String(value ?? "");
}
export function selectRows(rows: ResultRow[], query: string, order?: Order) {
  const term = query.trim().toLowerCase();
  const filtered = term
    ? rows.filter((row) =>
        Object.values(row).some((value) =>
          cellText(value).toLowerCase().includes(term),
        ),
      )
    : rows;
  if (!order) return filtered;
  return [...filtered].sort((a, b) => {
    const x = cell(a, order.column),
      y = cell(b, order.column);
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    const delta =
      typeof x === "number" && typeof y === "number"
        ? x - y
        : collator.compare(cellText(x), cellText(y));
    return order.descending ? -delta : delta;
  });
}
function csvField(value: JsonValue | undefined) {
  const text = cellText(value);
  const guard =
    typeof value === "string" && /^(?:[\t\r\n]|\s*[=+@\-＝＋＠－])/u.test(text);
  return '"' + (guard ? "'" : "") + text.replace(/"/g, '""') + '"';
}
export function tableCsv(rows: ResultRow[], columns: string[]) {
  return (
    "\ufeff" +
    [
      columns.map(csvField).join(","),
      ...rows.map((row) =>
        columns.map((key) => csvField(cell(row, key))).join(","),
      ),
    ].join("\r\n")
  );
}
export function downloadResult(name: string, text: string, mime: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: mime + ";charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
