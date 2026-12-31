import type { KeyboardEvent } from "react";

/** Reuse each panel's click path without sending tab navigation to the canvas. */
function navigateTabs(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
  if (!step && event.key !== "Home" && event.key !== "End") return;
  const current = event.currentTarget;
  const tabs = Array.from(current.parentElement!.querySelectorAll<HTMLButtonElement>(':scope > [role="tab"]:enabled'));
  const index = tabs.indexOf(current);
  if (index < 0) return;
  event.preventDefault();
  event.stopPropagation();
  const next = tabs[step ? (index + step + tabs.length) % tabs.length : event.key === "Home" ? 0 : tabs.length - 1];
  if (next !== current) {
    next.focus();
    next.click();
  }
}

export function workflowTab(selected: boolean) {
  return { type: "button", role: "tab", "aria-selected": selected, tabIndex: selected ? 0 : -1, onKeyDown: navigateTabs } as const;
}
