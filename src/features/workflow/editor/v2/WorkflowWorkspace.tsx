import type { SavedRunOutput } from "./RunFeedback";
import { createContext, useEffect, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, MoreHorizontal, Play, XCircle } from "lucide-react";
import { OPEN_MODAL_SELECTOR } from "@/shared/ui/escapeLayer";

// The course owns delivery, eligibility and grading. These slots only present it.
export type WorkspaceContext = {
  link?: (disabled: boolean) => ReactNode;
  back?: string;
  pending?: boolean;
  notice?: ReactNode;
  badge?: ReactNode;
  courseStatus?: ReactNode;
  picker?: (disabled: boolean) => ReactNode;
  actions?: ReactNode;
  caseName?: string;
  rerunCase?: () => void;
  assessment?: {
    runId: string;
    snapshot: SavedRunOutput;
  };
};
export const WorkflowWorkspace = createContext<WorkspaceContext>({});

export function ToolMenu({ children, label, split, attention }: {
  children: ReactNode; label: string; split?: boolean; attention?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [open, toggle] = useState(false);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: Event) => {
      if (event.target instanceof Element && host.current && !host.current.contains(event.target) &&
          event.target.closest(OPEN_MODAL_SELECTOR) === host.current.closest(OPEN_MODAL_SELECTOR)) toggle(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [open]);
  return <div className={'wf-tool-menu' + (attention ? " attention" : "")} ref={host}
    onKeyDown={e => {
      if (open && e.key === "Escape" && !e.defaultPrevented &&
          (e.target as Element).closest(OPEN_MODAL_SELECTOR) === e.currentTarget.closest(OPEN_MODAL_SELECTOR)) {
        e.preventDefault();
        e.stopPropagation();
        toggle(false);
        host.current?.querySelector("button")?.focus();
      }
    }}>
    <button type="button" title={label} aria-label={label} aria-expanded={open} onClick={() => toggle(!open)}>
      {split ? <ChevronDown size={16}/> : <MoreHorizontal size={18}/>}
    </button>
    <div className="wf-tool-popover" hidden={!open} onClick={e => {
      if ((e.target as Element).closest("[data-dismiss],.wf-variable-environment-resources")) toggle(false);
    }}>{children}</div>
  </div>;
}

export function CaseRunButton({ disabled, run, all }: {
  disabled: boolean; run(): void; all(): void;
}) {
  return <div className="wf-case-run">
    <button type="button" aria-label="运行当前案例" disabled={disabled} onClick={run}>
      <Play size={16}/>运行<span>案例</span>
    </button>
    <ToolMenu split label="更多运行选项">
      <button type="button" disabled={disabled} data-dismiss onClick={all}>运行全部案例</button>
    </ToolMenu>
  </div>;
}

export type ResultPage = "output" | "steps" | "review";
export function RunTabs({ value, select }: {
  value: ResultPage; select(page: ResultPage): void;
}) {
  return <div className="wf-feedback-tabs" role="group" aria-label="运行详情">
    {(["output", "steps", "review"] as const).map((page, index) =>
      <button type="button" key={page} aria-pressed={page === value} onClick={() => select(page)}>
        {["运行结果","执行过程","改进建议"][index]}
      </button>
    )}
  </div>;
}

export function RunDock({ status, success, preview, caption, collapsed, toggle, inspect, action, children }: {
  status: string; success: boolean; preview: string; caption?: string;
  collapsed: boolean; toggle(): void; inspect(page: ResultPage): void; action: ReactNode; children: ReactNode;
}) {
  const Icon = success ? CheckCircle2 : XCircle;
  return <aside className={"wf-run-result-card wf-feedback" + (collapsed ? " collapsed" : "")} aria-label="运行结果">
    <header>
      <strong className={success ? "ok" : "issue"} role="status"><Icon size={16}/>{status}</strong>
      <span className="wf-run-result-summary" title={[caption, preview].filter(Boolean).join(" · ")}>
        {caption && <b>{caption}</b>}
        {collapsed && preview && (caption ? " · " + preview : preview)}
      </span>
      <button type="button" className="wf-feedback-detail" onClick={() => inspect("output")}>查看详情</button>
      <button type="button" className="wf-feedback-grade" onClick={() => inspect("review")}>改进建议</button>
      <button type="button" className="wf-run-result-toggle" aria-expanded={!collapsed}
        aria-label={collapsed ? "展开运行结果" : "收起运行结果"} onClick={toggle}>
        {collapsed ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}
      </button>
    </header>
    {action && <div className="wf-feedback-action">{action}</div>}
    <div className="wf-feedback-body" inert={collapsed}>
      <div>{children}</div>
    </div>
  </aside>;
}
