import { Maximize2 } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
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

export function PanelActions({ expand, variant = "primary", label = "放大" }: { expand: PanelExpandTarget; label?: string; variant?: "primary" | "secondary" }) {
  const navigate = useNavigate();
  const location = useLocation();
  if (expand.kind === "none") return null;
  const open = () => {
    if (expand.kind === "overlay" || expand.kind === "in-place") { expand.onOpen(); return; }
    const current = `${location.pathname}${location.search}${location.hash}`;
    const returnTo = expand.courseEntry?.returnTo ?? current;
    navigate(expand.href, {
      state: expand.courseEntry ? { ...courseEntryState(expand.courseEntry.source, returnTo), returnTo } : { returnTo }
    });
  };
  return <div className="ef-object-panel-actions">
    <button type="button" className={`ef-ui-btn ef-ui-btn--${variant} ef-ui-btn--32`} onClick={open}><Maximize2 size={13} aria-hidden="true" />{label}</button>
  </div>;
}
