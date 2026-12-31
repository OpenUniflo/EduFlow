import {useCallback,useLayoutEffect,useId,useRef,useState,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {Button} from "@/shared/ui/Button";
import "./practice.css";

export function PracticeDialog({label,close,children,className=""}:{label:string;close():void;children:ReactNode;className?:string}) {
  const dialog=useRef<HTMLDialogElement>(null);
  // Close before the portal detaches so the browser restores focus to its opener.
  useLayoutEffect(()=>{
    const element=dialog.current!;
    element.showModal();
    return ()=>element.close();
  },[]);
  return createPortal(<dialog ref={dialog} className={"cw-card cw-example-dialog "+className} aria-label={label}
    onKeyDown={event=>{if(event.key==="Escape")event.stopPropagation();}}
    onCancel={event=>{event.preventDefault();close();}}>
    {children}
  </dialog>,document.body);
}

// Async verification temporarily disables the submit button, so showModal
// may see the body as its opener. Restore the actual trigger only on cancel.
export function useSubmitConfirmation() {
  const [trigger,setSubmitTrigger]=useState<HTMLButtonElement | null>(null);
  const returnFocus=useRef<HTMLButtonElement | null>(null);
  const cancelSubmit=useCallback(()=>{
    returnFocus.current=trigger;
    setSubmitTrigger(null);
  },[trigger]);
  useLayoutEffect(()=>{
    const button=returnFocus.current;
    returnFocus.current=null;
    if(!trigger && button?.isConnected && !button.disabled)button.focus({preventScroll:true});
  },[trigger]);
  return {confirming:!!trigger,setSubmitTrigger,cancelSubmit};
}

/** The caller owns the frozen object, validation and command. */
export function PracticeConfirmDialog({ titleId, native, kicker, title, description, children, cancelLabel, confirmLabel, confirmIcon, busy = false, confirmDisabled = false, onCancel, onConfirm }: {
  titleId?: string;
  native?: boolean;
  kicker: string;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  cancelLabel: string;
  confirmLabel: string;
  confirmIcon?: ReactNode;
  busy?: boolean;
  confirmDisabled?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const id=useId();
  const content=<>
    <div className="ef-practice-confirm-head">
      <span className="ef-practice-overlay-kicker">{kicker}</span>
      <h3 id={titleId??id}>{title}</h3>
      {description ? <p>{description}</p> : null}
    </div>
    {children}
    <div className="ef-practice-overlay-actions">
      <Button variant="secondary" disabled={busy} onClick={onCancel}>{cancelLabel}</Button>
      <Button variant="primary" loading={busy} disabled={confirmDisabled} onClick={onConfirm}>{confirmLabel}{confirmIcon}</Button>
    </div>
  </>;
  if(native)return <PracticeDialog label={title} close={()=>{if(!busy)onCancel();}}>
    <div className="ef-practice-confirm">{content}</div>
  </PracticeDialog>;
  return <div className="ef-practice-confirm ef-practice-overlay-card" role="dialog" aria-modal="true" aria-labelledby={titleId??id}>
    {content}
  </div>;
}
