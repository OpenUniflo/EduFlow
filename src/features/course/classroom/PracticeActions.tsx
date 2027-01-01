import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { ChevronDown, Ellipsis } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import "./practiceActions.css";

// Keep the trigger and its actions in the same tab order, including inside dialogs.
export function PracticeActions({ label, icon, disabled, trigger, children }: {
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  trigger?: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}) {
  const own = useRef<HTMLButtonElement>(null);
  const button = trigger ?? own;
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const open = expanded && !disabled;
  function dismiss() {
    setExpanded(false);
    button.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (disabled) setExpanded(false);
    if (!open) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setExpanded(false);
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
    };
  }, [open, disabled]);
  return <div className="cw-practice-actions" ref={root} onKeyDown={event=>{
    if (open && event.key==="Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }
  }}>
    <Button ref={button} variant={icon?"ghost":"icon"} disabled={disabled}
      aria-label={label} title={label} aria-expanded={open} aria-controls={open?id:undefined}
      onClick={event=>{if (event.detail<2) setExpanded(!open);}}>
      {icon?<>{icon}{label}<ChevronDown size={14} aria-hidden/></>:<Ellipsis size={18} aria-hidden/>}
    </Button>
    {open && <div className="cw-practice-menu" id={id} role="group" aria-label={label}
      onClick={event=>{if ((event.target as Element).closest("button:not(:disabled),a")) dismiss();}}>
      {children}
    </div>}
  </div>;
}
