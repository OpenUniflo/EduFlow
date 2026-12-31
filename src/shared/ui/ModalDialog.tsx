import { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type KeyboardEvent } from "react";

type Props = Omit<ComponentPropsWithoutRef<"dialog">, "open" | "onCancel"> & {
  onDismiss: () => void;
};

/** Use the browser's top layer, including when opened over another form. */
export function ModalDialog({ onDismiss, onKeyDown, ...props }: Props) {
  const reference = useRef<HTMLDialogElement>(null);
  // Capture before React's autoFocus runs, including the selection in an editor.
  const [previous] = useState(() => {
    if (typeof document === "undefined") return null;
    const target = document.activeElement;
    if (!(target instanceof HTMLElement)) return null;
    const field = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target : null;
    const start = field?.selectionStart;
    const end = field?.selectionEnd;
    const direction = field?.selectionDirection;
    const value = field?.value;
    return () => {
      if (!target.isConnected) return;
      target.focus({ preventScroll: true });
      // Some browsers select the entire field on returning from the top layer.
      if (field && field.value === value && start != null && end != null) {
        field.setSelectionRange(start, end, direction ?? undefined);
      }
    };
  });
  useLayoutEffect(() => {
    const dialog = reference.current;
    dialog?.showModal?.();
    return () => {
      dialog?.close?.();
      previous?.();
    };
  }, [previous]);

  function trapTab(event: KeyboardEvent<HTMLDialogElement>) {
    onKeyDown?.(event);
    if (event.defaultPrevented || event.key !== "Tab") return;
    const dialog = event.currentTarget;
    const focusable = [...dialog.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')].filter(element => element.getClientRects().length > 0);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (!dialog.contains(active)) { event.preventDefault(); first.focus(); }
    else if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
  }
  return <dialog {...props} ref={reference} onKeyDown={trapTab} onCancel={event => {
    event.preventDefault();
    event.stopPropagation();
    onDismiss();
  }} />;
}
