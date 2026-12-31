import type { ReactNode } from "react";
import { resourceDialog } from "./resourceDialog";

/** Native modal used above the resource-center dialog; keeps focus inside and restores it. */
export function McpModal({ title, subtitle, onClose, children, footer, wide = false }: {
  title: string; subtitle?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  return <dialog
    {...resourceDialog(onClose)}
    className={`wf-mcp-modal${wide ? " is-wide" : ""}`}
    aria-label={title}
  >
    <header className="wf-mcp-modal-head">
      <div><h3>{title}</h3>{subtitle ? <p>{subtitle}</p> : null}</div>
      <button type="button" aria-label={`关闭${title}`} onClick={onClose}>关闭</button>
    </header>
    <div className="wf-mcp-modal-body">{children}</div>
    {footer ? <footer className="wf-mcp-modal-foot">{footer}</footer> : null}
  </dialog>;
}
