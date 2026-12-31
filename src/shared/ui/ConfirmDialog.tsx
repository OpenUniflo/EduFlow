import { useId, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "./Button";
import { ModalDialog } from "./ModalDialog";
import "./confirmDialog.css";

/** Keep review content scrollable while both decisions remain visible. */
export function ConfirmDialog({ title, confirmLabel, cancelLabel = "取消", danger = false, busy = false, disabled = false, error, onConfirm, onCancel, children }: {
  title: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  disabled?: boolean;
  error?: string;
  onConfirm?: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return <ModalDialog className="ef-confirm nokey" aria-labelledby={id}
    aria-describedby={error ? id + "-error" : undefined} onDismiss={() => { if (!busy) onCancel(); }}>
    <header className="ef-confirm-head">
      <h2 id={id}>{title}</h2>
      <Button variant="ghost" size="32" className="ef-create-close" aria-label={"关闭" + title}
        autoFocus disabled={busy} onClick={onCancel} icon={<X size={18} aria-hidden />} />
    </header>
    <div className="ef-confirm-body">{children}</div>
    {error && <p id={id + "-error"} role="alert">{error}</p>}
    <footer className="ef-confirm-actions">
      <Button onClick={onCancel} disabled={busy}>{cancelLabel}</Button>
      {onConfirm && <Button variant="primary" className={danger ? "ef-confirm-danger" : undefined}
        loading={busy} disabled={disabled} onClick={onConfirm}>{confirmLabel ?? "确认"}</Button>}
    </footer>
  </ModalDialog>;
}
