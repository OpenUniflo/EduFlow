import { useId, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { ModalDialog } from "@/shared/ui/ModalDialog";
import "./workflowV2.css";

/** Native modal dialog supplies keyboard trapping; closure restores the initiating control. */
export function WorkflowDialog({ title, error, onClose, children, className = "", showClose = true }: { title: string; error?: string; className?: string; onClose: () => void; children: ReactNode; showClose?: boolean }) {
  const id = useId();
  const errorId = `${id}-error`;
  return <ModalDialog className={`wf-v2-migration nokey ${className}`} aria-labelledby={id}
    aria-describedby={error ? errorId : undefined} onDismiss={onClose}>
    <header className="wf-v2-dialog-header">
      <span id={id} className="wf-v2-dialog-title">{title}</span>
      {showClose && <Button variant="ghost" size="32" className="ef-create-close" autoFocus
        aria-label={`关闭${title}`} onClick={onClose} icon={<X size={18} aria-hidden />} />}
      {error && <p id={errorId} className="wf-v2-dialog-error" role="alert" tabIndex={0}>{error}</p>}
    </header>
    {children}
  </ModalDialog>;
}
