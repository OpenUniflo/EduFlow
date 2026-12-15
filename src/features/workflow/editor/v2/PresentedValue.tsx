import { useState, type ReactNode } from "react";
import type { JsonValue } from "../../domain/v2/types";
import { tableColumns, type ResultRow } from "./resultRows";
import { ResultTable } from "./ResultTable";
import { ResultTree } from "./ResultTree";
import { ResultMarkdown } from "./ResultMarkdown";
import { ResultAssets, asAsset } from "./ResultAssets";
import { publicLink, row, unwrap } from "./resultContent";
import "./presentedValue.css";

function Cards({ records }: { records: ResultRow[] }) {
  const [limit, more] = useState(10);
  return (
    <div className="wf-rich rr-cards">
      <div className="wf-rich-meta">相关文档 · {records.length} 条</div>
      {records.slice(0, limit).map((r, i) => {
        const url = publicLink(r.url ?? r.href ?? r.link ?? r.contentUrl);
        const body =
          r.content ?? r.body ?? r.text ?? r.description ?? r.summary;
        const text =
          typeof body === "string" ? body : JSON.stringify(body ?? "");
        const summary = String(r.summary ?? r.description ?? text)
          .replace(/^#+\s.*$/gm, "")
          .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
          .replace(/[*|]+/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        return (
          <article key={i}>
            <strong>
              {i + 1}. {String(r.title)}
            </strong>
            {summary && (
              <p>
                {summary.slice(0, 160)}
                {summary.length > 160 ? "…" : ""}
              </p>
            )}
            {url && (
              <a href={url.href} target="_blank" rel="noopener noreferrer">
                {url.hostname} · 查看原文 ↗
              </a>
            )}
            {text && (
              <details>
                <summary>查看正文</summary>
                <ResultMarkdown text={text} />
              </details>
            )}
          </article>
        );
      })}
      {records.length > limit && (
        <button
          type="button"
          className="rr-action"
          onClick={() => more(limit + 10)}
        >
          再显示 10 条
        </button>
      )}
    </div>
  );
}
function card(r: ResultRow) {
  return (
    typeof r.title === "string" &&
    Boolean(
      r.content ||
        r.body ||
        r.text ||
        r.description ||
        r.summary ||
        r.url ||
        r.href ||
        r.link ||
        r.contentUrl,
    )
  );
}
export function PresentedValue({
  value,
  mode = "auto",
  fallback,
}: {
  value: JsonValue;
  mode?: string;
  fallback: ReactNode;
}) {
  if (mode === "text") return fallback;
  if (mode === "structured" && value !== null && typeof value === "object")
    return <ResultTree value={value} />;
  const data = unwrap(value);
  if (
    typeof data === "string" &&
    (mode === "markdown" ||
      (mode === "auto" &&
        /(^#{1,6} |\*\*.+\*\*|^\x60\x60\x60|\]\(https:\/\/|^\s*[-*>] |^\s*\|?\s*:?-{2,}:?\s*\|)/m.test(
          data,
        )))
  )
    return <ResultMarkdown text={data} />;
  const items = Array.isArray(data) ? data : [data];
  const assets = items.map((v) => asAsset(v, mode));
  if (
    assets.length &&
    assets.every((a) => a !== undefined) &&
    (mode === "auto" ||
      mode === "file" ||
      (mode === "image" && assets.every((a) => a.kind === "image")) ||
      (mode === "media" &&
        assets.every((a) => ["audio", "video"].includes(a.kind))))
  )
    return <ResultAssets assets={assets} />;
  if (items.length && items.every(row)) {
    if ((mode === "auto" || mode === "cards") && items.every(card))
      return <Cards records={items} />;
    if (Array.isArray(data) && (mode === "table" || mode === "auto")) {
      const columns = tableColumns(items);
      if (
        columns.length &&
        (mode === "table" ||
          columns.some((k) =>
            items.every((r) => Object.prototype.hasOwnProperty.call(r, k)),
          ))
      )
        return <ResultTable columns={columns} rows={items} />;
    }
  }
  if (mode !== "auto")
    return (
      <>
        <p className="wf-field-note">
          返回内容与所选展示方式不符，已按实际类型展示。
        </p>
        <PresentedValue value={value} fallback={fallback} />
      </>
    );
  if (data !== null && typeof data === "object")
    return <ResultTree value={data} />;
  if (data !== value)
    return <span className="wf-data-text">{String(data ?? "空值")}</span>;
  return fallback;
}
