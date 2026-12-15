import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Maximize2, Minimize2, X } from "lucide-react";
import { RunTabs, type ResultPage } from "./WorkflowWorkspace";
import "./runDetails.css";

// A single mounted tree keeps the table, text selection and disclosure state when resizing.
export function RunDetailsPanel({
  page,
  select,
  close,
  children,
  enabled = true,
}: {
  page: ResultPage;
  select: (page: ResultPage) => void;
  close?: () => void;
  children: ReactNode;
  enabled?: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [large, expand] = useState(false);
  useLayoutEffect(() => {
    if (!enabled) {
      expand(false);
      return;
    }
    const el = frame.current!;
    const positions = () =>
      Array.from(
        el.querySelectorAll<HTMLElement>(
          ".rd-content,.wf-rich-table,.wf-readable-output",
        ),
      ).map((node) => ({ node, top: node.scrollTop, left: node.scrollLeft }));
    function restore(saved: ReturnType<typeof positions>) {
      for (const { node, top, left } of saved) {
        node.scrollLeft = left;
        node.scrollTop = top;
      }
    }
    const saved = positions();
    let expandedPositions: ReturnType<typeof positions> = [];
    if (large) {
      el.popover = "manual";
      el.showPopover();
      toggle.current?.focus({ preventScroll: true });
      restore(saved);
      // The wider viewport can clamp both offsets, especially near the last row.
      expandedPositions = positions();
    }
    function key(e: KeyboardEvent) {
      if (!large || !el.matches(":popover-open")) return;
      if (e.key === "Escape") {
        if (el.querySelector(".rt-options,dialog[open]")) return;
        e.stopPropagation();
        e.preventDefault();
        expand(false);
      } else if (e.key === "Tab") {
        const items = Array.from(
          el.querySelectorAll<HTMLElement>(
            "button:not(:disabled),a[href],input,select,summary,[tabindex='0']",
          ),
        ).filter((n) => n.getClientRects().length);
        const first = items[0],
          last = items[items.length - 1];
        if (document.activeElement === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
      }
    }
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      if (large) {
        const before = positions();
        if (el.matches(":popover-open")) el.hidePopover();
        el.removeAttribute("popover");
        restore(
          before.map((item) => {
            const prior = saved.find((pos) => pos.node === item.node);
            const start = expandedPositions.find(
              (pos) => pos.node === item.node,
            );
            if (!prior || !start) return item;
            return {
              node: item.node,
              left: item.left === start.left ? prior.left : item.left,
              top: item.top === start.top ? prior.top : item.top,
            };
          }),
        );
        toggle.current?.focus({ preventScroll: true });
      }
    };
  }, [enabled, large]);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [page]);
  if (!enabled) return children;
  const Icon = large ? Minimize2 : Maximize2;
  return (
    <div
      ref={frame}
      className="wf-run-details"
      role={large ? "dialog" : "region"}
      aria-label="运行详情"
      aria-modal={large || undefined}
    >
      <header className="rd-title">
        <h2>运行详情</h2>
        <button
          type="button"
          ref={toggle}
          onClick={() => expand(!large)}
          title={large ? "恢复大小" : "放大运行详情"}
          aria-label={large ? "恢复大小" : "放大运行详情"}
        >
          <Icon size={17} />
        </button>
        {close && (
          <button type="button" onClick={close} aria-label="关闭详情面板">
            <X size={18} />
          </button>
        )}
      </header>
      <RunTabs value={page} select={select} />
      <div className="rd-content" ref={scroll} data-page={page}>
        {children}
      </div>
    </div>
  );
}
