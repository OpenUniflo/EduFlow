import "./runDetails.css";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Copy,
} from "lucide-react";
import {
  cell,
  cellText,
  columnWidth,
  downloadResult,
  selectRows,
  tableCsv,
  type ResultRow,
  type Order,
} from "./resultRows";

import { ExportCsv, ResultSearch } from "./ResultControls";

function TableCell({
  value,
  notify,
}: {
  value: string;
  notify: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [clipped, clip] = useState(false);
  const content = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = content.current;
    if (!el || open) return;
    const check = () => clip(el.scrollHeight > el.clientHeight + 1);
    check();
    const watcher = new ResizeObserver(check);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [value, open]);
  return (
    <td>
      <span className="rt-text" ref={content} data-open={open}>
        {value}
      </span>
      {clipped && (
        <button
          type="button"
          className="rt-more"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "收起" : "展开"}
        </button>
      )}
      {value && (
        <button
          type="button"
          className="rt-copy"
          aria-label="复制单元格"
          title="复制单元格"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              notify("已复制单元格");
            } catch {
              notify("复制失败，请手动选择文字");
            }
          }}
        >
          <Copy size={13} />
        </button>
      )}
    </td>
  );
}

export function ResultTable({
  rows,
  columns,
}: {
  rows: ResultRow[];
  columns: string[];
}) {
  const [query, search] = useState("");
  const [order, sort] = useState<Order>();
  const [size, resize] = useState(20);
  const [page, go] = useState(1);
  const [notice, setNotice] = useState("");
  const table = useRef<HTMLDivElement>(null);
  const [overflow, markOverflow] = useState(false);
  useLayoutEffect(() => {
    const el = table.current!;
    const measure = () => markOverflow(el.scrollWidth > el.clientWidth + 1);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [columns]);
  const timer = useRef<number>(undefined);
  useLayoutEffect(() => () => window.clearTimeout(timer.current), []);
  function notify(message: string) {
    window.clearTimeout(timer.current);
    setNotice(message);
    timer.current = window.setTimeout(() => setNotice(""), 2400);
  }
  const view = useMemo(
    () => selectRows(rows, query, order),
    [rows, query, order],
  );
  const pages = Math.max(1, Math.ceil(view.length / size));
  const current = Math.min(page, pages);
  const start = (current - 1) * size;
  useLayoutEffect(() => {
    if (table.current) table.current.scrollTop = 0;
  }, [current, query, order, size]);
  const widths = useMemo(
    () => columns.map((key) => columnWidth(rows, key)),
    [rows, columns],
  );
  function save(filtered: boolean) {
    const data = filtered ? view : selectRows(rows, "", order);
    try {
      downloadResult(
        "运行结果-" +
          (filtered ? "筛选" : "全部") +
          "-" +
          data.length +
          "条.csv",
        tableCsv(data, columns),
        "text/csv",
      );
      notify("已导出 " + data.length + " 条");
    } catch {
      notify("导出失败，请重试");
    }
  }
  return (
    <div className="wf-rich rt">
      <div className="rt-tools">
        <ResultSearch
          label="搜索表格"
          placeholder="搜索全部列"
          value={query}
          change={(q) => {
            search(q);
            go(1);
          }}
        />
        <ExportCsv
          total={rows.length}
          filtered={query.trim() ? view.length : undefined}
          save={save}
        />
      </div>
      <div className="rt-meta">
        <span>
          数据表 · {rows.length} 条
          {query.trim() && " · 匹配 " + view.length + " 条"}
        </span>
        {order && (
          <button
            type="button"
            onClick={() => {
              sort(undefined);
              go(1);
            }}
          >
            恢复原序
          </button>
        )}
        {overflow && !notice && !order && <span>左右滚动查看更多列</span>}
        {notice && <span role="status">{notice}</span>}
      </div>
      <div
        className="wf-rich-table"
        tabIndex={0}
        ref={table}
        role="region"
        aria-label="表格内容"
      >
        <table
          aria-label="运行结果表格"
          style={{ minWidth: widths.reduce((a, b) => a + b, 0) }}
        >
          <colgroup>
            {columns.map((key, i) => (
              <col key={key} style={{ width: widths[i] }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {columns.map((key) => {
                const active = order?.column === key;
                const Icon = active
                  ? order.descending
                    ? ArrowDown
                    : ArrowUp
                  : ArrowUpDown;
                return (
                  <th
                    key={key}
                    scope="col"
                    aria-sort={
                      active
                        ? order.descending
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => {
                        go(1);
                        sort(
                          active && order.descending
                            ? undefined
                            : { column: key, descending: active },
                        );
                      }}
                    >
                      {key}
                      <Icon size={13} />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {view.slice(start, start + size).map((row, i) => (
              <tr key={start + i}>
                {columns.map((key) => {
                  const value = cellText(cell(row, key));
                  return (
                    <TableCell
                      key={key + ":" + value}
                      value={value}
                      notify={notify}
                    />
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!view.length ? (
        <div className="rt-meta">
          没有匹配的记录
          <button type="button" onClick={() => search("")}>
            清空搜索
          </button>
        </div>
      ) : (
        <div className="rt-pages">
          <span>
            {start + 1}–{Math.min(start + size, view.length)} / {view.length} 条
          </span>
          <select
            aria-label="每页条数"
            value={size}
            onChange={(e) => {
              resize(Number(e.target.value));
              go(1);
            }}
          >
            {[10, 20, 50, 100].map((n) => (
              <option key={n} value={n}>
                {n} 条/页
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-label="上一页"
            disabled={current <= 1}
            onClick={() => go(current - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          <select
            aria-label="跳转页码"
            value={current}
            onChange={(e) => go(Number(e.target.value))}
          >
            {Array.from({ length: pages }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1} / {pages}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-label="下一页"
            disabled={current >= pages}
            onClick={() => go(current + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
