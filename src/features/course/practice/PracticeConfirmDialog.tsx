import {useCallback,useLayoutEffect,useId,useRef,useState,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {ModalDialog} from "@/shared/ui/ModalDialog";
import {Button} from "@/shared/ui/Button";
import "./practice.css";

export function PracticeDialog({label,close,children,className=""}:{label:string;close():void;children:ReactNode;className?:string}) {
  return createPortal(<ModalDialog className={"cw-card cw-example-dialog "+className} aria-label={label}
    onKeyDown={event=>{if(event.key==="Escape")event.stopPropagation();}}
    onDismiss={close}>
    {children}
  </ModalDialog>,document.body);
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
  if(native)return <PracticeDialog className="ef-practice-confirm-dialog" label={title} close={()=>{if(!busy)onCancel();}}>
    <div className="ef-practice-confirm">{content}</div>
  </PracticeDialog>;
  return <div className="ef-practice-confirm ef-practice-overlay-card" role="dialog" aria-modal="true" aria-labelledby={titleId??id}>
    {content}
  </div>;
}

type ConfirmOptions={title:string;confirmLabel:string;kicker:string};
const switchWork:ConfirmOptions={kicker:"工作流",title:"更换工作流？",confirmLabel:"确认更换"};

/** Resolve once, including when the containing editor is closed mid-confirmation. */
export function usePracticeConfirmation(options:ConfirmOptions=switchWork){
  const [prompt,show]=useState<ConfirmOptions & {description:string}>();
  const pending=useRef<((allowed:boolean)=>void)|undefined>(undefined);
  useLayoutEffect(()=>()=>{pending.current?.(false);pending.current=undefined;},[]);
  function ask(description:string,labels=options){
    if(pending.current)return Promise.resolve(false);
    return new Promise<boolean>(resolve=>{
      pending.current=resolve;
      show({description,...labels});
    });
  }
  function finish(allowed:boolean){
    const resolve=pending.current;
    pending.current=undefined;
    show(undefined);
    resolve?.(allowed);
  }
  const dialog=prompt && <PracticeConfirmDialog native {...prompt} cancelLabel="取消"
    onCancel={()=>finish(false)} onConfirm={()=>finish(true)}/>;
  return {ask,dialog};
}
