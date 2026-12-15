import { useEffect, useRef, useState } from "react";
import { Search, ChevronDown, Download, Copy, Check } from "lucide-react";

export function ResultSearch({
  label,
  placeholder,
  value,
  change,
}: {
  label: string;
  placeholder: string;
  value: string;
  change: (s: string) => void;
}) {
  return (
    <label className="rt-search">
      <Search size={15} aria-hidden />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }}
      />
    </label>
  );
}

export function CopyValue({ value, label }: { value: string; label: string }) {
  const [state, set] = useState("");
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => set(""), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <button
      type="button"
      className="rr-action"
      aria-label={label}
      title={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          set("已复制");
        } catch {
          set("请手动复制");
        }
      }}
    >
      {state === "已复制" ? <Check size={14} /> : <Copy size={14} />}
      <span role="status">{state || label}</span>
    </button>
  );
}

export function ExportCsv({
  total,
  filtered,
  save,
}: {
  total: number;
  filtered?: number;
  save: (filtered: boolean) => void;
}) {
  const [open, toggle] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    toggle(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!open) return;
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) toggle(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div
      className="rt-export"
      ref={root}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          toggle(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          if (!open) toggle(true);
          const host = e.currentTarget;
          requestAnimationFrame(() => {
            const options = Array.from(
              host.querySelectorAll<HTMLButtonElement>(
                ".rt-options button:not(:disabled)",
              ),
            );
            const current = options.findIndex(
              (item) => item === document.activeElement,
            );
            const next =
              e.key === "ArrowUp"
                ? current <= 0
                  ? options.length - 1
                  : current - 1
                : (current + 1) % options.length;
            options[next]?.focus({ preventScroll: true });
          });
        } else if (e.key === "Escape" && open) {
          e.stopPropagation();
          e.preventDefault();
          close();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        aria-expanded={open}
        title="导出全部 CSV 或筛选结果"
        onClick={(event) => {
          // WebKit leaves focus on the canvas after a pointer click.
          event.currentTarget.focus({ preventScroll: true });
          toggle(!open);
        }}
      >
        <Download size={15} />
        导出 CSV
        <ChevronDown size={13} />
      </button>
      {open && (
        <div
          className="rt-options"
          role="group"
          aria-label="导出范围"
          // Keep focus inside the disclosure until the click is delivered (WebKit).
          onMouseDown={(event) => event.preventDefault()}
        >
          <button
            type="button"
            onClick={() => {
              close();
              save(false);
            }}
          >
            全部数据 <span>{total} 条</span>
          </button>
          <button
            type="button"
            disabled={!filtered}
            onClick={() => {
              close();
              save(true);
            }}
          >
            筛选结果{" "}
            <span>{filtered === undefined ? "未筛选" : filtered + " 条"}</span>
          </button>
        </div>
      )}
    </div>
  );
}
