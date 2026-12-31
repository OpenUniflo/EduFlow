import type { KeyboardEvent, MouseEvent, SyntheticEvent } from "react";

// Stable across edits. Close before React detaches the dialog so the browser
// restores the original trigger, including when it lives in another dialog.
function mountDialog(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  // A resource action can simultaneously collapse its “more” menu.
  document.activeElement?.closest("details:not([open])")?.querySelector("summary")?.focus({ preventScroll: true });
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  return () => { if (dialog.open) dialog.close?.(); };
}

export function resourceDialog(close: () => void, busy = false) {
  return {
    ref: mountDialog,
    role: "dialog",
    "aria-modal": true,
    onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
      if (event.key === "Escape") event.stopPropagation();
    },
    onCancel(event: SyntheticEvent<HTMLDialogElement>) {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) close();
    },
    onClick(event: MouseEvent<HTMLDialogElement>) {
      if (busy || event.target !== event.currentTarget) return;
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close();
    },
  } as const;
}
