import type { ReactNode } from "react";
import { Maximize2, X } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { courseEntryState, type CourseEntrySource } from "@/features/course/pages/courseEntry";

/**
 * Every panel declares exactly one expand destination:
 * - a dedicated page URL,
 * - an in-place page form when the panel already owns a larger mounted form,
 * - or an overlay opener when the object has no dedicated page.
 *
 * The component owns the label, placement and return-to-conversation state, so
 * panels cannot grow their own "放大" plus "进入页面" pair.
 */
export type PanelExpandTarget =
  | { kind: "page"; href: string; courseEntry?: { source: CourseEntrySource; returnTo: string } }
  | { kind: "in-place"; onOpen(): void }
  | { kind: "overlay"; onOpen(): void }
  | { kind: "none" };

export function PanelActions({ expand, variant = "primary", label = "放大", iconOnly = false }: { expand: PanelExpandTarget; iconOnly?: boolean; label?: string; variant?: "primary" | "secondary" }) {
  const location = useLocation();
  if (expand.kind === "none") return null;
  const className = `ef-ui-btn ef-ui-btn--${variant} ef-ui-btn--32`;
  const content = <><Maximize2 size={13} aria-hidden="true" />{iconOnly ? null : label}</>;
  const entry = expand.kind === "page" ? expand.courseEntry : undefined;
  const returnTo = entry?.returnTo ?? location.pathname + location.search + location.hash;
  return <div className="ef-object-panel-actions">
    {expand.kind === "page"
      ? <Link className={className} aria-label={iconOnly ? label : undefined} to={expand.href} state={entry ? { ...courseEntryState(entry.source, returnTo), returnTo } : { returnTo }}>{content}</Link>
      : <button type="button" className={className} aria-label={iconOnly ? label : undefined} onClick={expand.onOpen}>{content}</button>}
  </div>;
}

export function PanelHeading({ icon, label, title, closeLabel, onClose }: {
  icon: ReactNode; label: string; title: string; closeLabel: string; onClose(): void;
}) {
  return <header className="ef-object-panel-head">
    <span className="ef-object-panel-icon" aria-hidden="true">{icon}</span>
    <div><span>{label}</span><h2>{title}</h2></div>
    <button type="button" className="ef-home-icon" onClick={onClose} aria-label={closeLabel}><X size={15} /></button>
  </header>;
}

export function PanelNotice({ message, retry }: { message: string; retry?: () => void }) {
  return <div className="ef-object-error" role="alert">
    <span>{message}</span>{retry && <button type="button" onClick={retry}>重试</button>}
  </div>;
}
