import { useMemo, useState } from "react";
import type { JsonValue } from "../../domain/v2/types";
import { CopyValue, ResultSearch } from "./ResultControls";

function Branch({
  value,
  term,
  depth = 0,
}: {
  value: JsonValue;
  term: string;
  depth?: number;
}) {
  const [limit, more] = useState(30);
  const entries = useMemo(
    () =>
      Object.entries(value as Record<string, JsonValue>)
        .sort(([a], [b]) =>
          Array.isArray(value) ? 0 : a.localeCompare(b, "zh-CN"),
        )
        .filter(
          ([key, v]) =>
            !term ||
            key.toLowerCase().includes(term) ||
            JSON.stringify(v).toLowerCase().includes(term),
        ),
    [value, term],
  );
  if (depth > 12) return <pre>{JSON.stringify(value, null, 2)}</pre>;
  if (!entries.length)
    return (
      <span>
        {term
          ? "没有匹配的字段或值"
          : Array.isArray(value)
            ? "空列表（[]）"
            : "无字段"}
      </span>
    );
  return (
    <div className="rr-branch">
      {entries.slice(0, limit).map(([key, v]) => (
        <Field
          key={key}
          name={Array.isArray(value) ? "[" + key + "]" : key}
          value={v}
          depth={depth}
          term={key.toLowerCase().includes(term) ? "" : term}
        />
      ))}
      {entries.length > limit && (
        <button
          type="button"
          className="rr-action"
          onClick={() => more(limit + 30)}
        >
          显示更多（剩余 {entries.length - limit} 项）
        </button>
      )}
    </div>
  );
}

function Field({
  name,
  value,
  term,
  depth,
}: {
  name: string;
  value: JsonValue;
  term: string;
  depth: number;
}) {
  const [open, set] = useState(Boolean(term));
  const nested = value !== null && typeof value === "object";
  return (
    <div className="rr-field">
      <div className="rr-line">
        {nested ? (
          <button
            type="button"
            className="rr-action"
            aria-expanded={open}
            onClick={() => set(!open)}
          >
            {open ? "▾" : "▸"} {name} · {Object.keys(value).length} 项
          </button>
        ) : (
          <>
            <strong>{name}</strong>
            <span>{JSON.stringify(value)}</span>
          </>
        )}
        <CopyValue
          value={
            typeof value === "string" ? value : JSON.stringify(value, null, 2)
          }
          label="复制字段"
        />
      </div>
      {open && nested && <Branch value={value} term={term} depth={depth + 1} />}
    </div>
  );
}
export function ResultTree({ value }: { value: JsonValue }) {
  const [query, set] = useState("");
  const term = query.trim().toLowerCase();
  return (
    <div className="wf-rich rt rr-tree">
      <div className="rt-tools">
        <ResultSearch
          value={query}
          change={set}
          label="搜索结构化数据"
          placeholder="搜索字段或值"
        />
        <CopyValue label="复制 JSON" value={JSON.stringify(value, null, 2)} />
      </div>
      <Branch key={term} value={value} term={term} />
    </div>
  );
}
