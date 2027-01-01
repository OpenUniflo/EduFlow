import {useContext, useLayoutEffect, useRef, type RefObject} from "react";
import {Link, useLocation} from "react-router-dom";
import {ChevronRight, CircleAlert, CircleCheck, Clock3, ReceiptText, RotateCcw, Undo2} from "lucide-react";
import {Button} from "@/shared/ui/Button";
import {useActivationGuard} from "@/shared/ui/useActivationGuard";
import {statusText} from "./client";
import type {PracticeDelivery, PracticeSubmission} from "./model";
import {deliveryActions} from "./practiceCommands";
import {RoundContext} from "./TaskRound";
import {receiptUrl} from "./receiptLinks";
import "./submissionHistory.css";

// One transient return target. Never retain answer text or use this as authorization.
type Origin = {key:string; owner:string; delivery:string; release:string; id:string; top:number; reuse?:string};
let origin: Origin | undefined;

export function draftFromReceipt(owner:string, delivery:string, release:string|undefined, key:string) {
  const target=origin;
  if(!target || target.key!==key || target.owner!==owner || target.delivery!==delivery ||
    target.release!==release)return;
  return (id:string)=>{target.reuse=id;};
}

export function SubmissionStatus({item,label}:{
  item:Pick<PracticeSubmission,"status"|"withdrawn_at">; label?:string;
}) {
  const state=item.withdrawn_at?"withdrawn":item.status;
  const Icon=state==="withdrawn"?Undo2:state==="accepted"?CircleCheck:state==="needs_revision"?CircleAlert:Clock3;
  return <span className="cw-attempt-status" data-status={state}>
    <Icon size={14} aria-hidden/>{item.withdrawn_at?"已撤回":label??statusText(item.status)}
  </span>;
}

export function SubmissionHistory({owner,d,historyRef,busy,onReuse,onWithdraw,withdrawInFooter}:{
  owner:string; d:PracticeDelivery; historyRef?:RefObject<HTMLElement|null>; busy?:boolean;
  onReuse?:(id:string)=>void; onWithdraw:(id:string)=>void; withdrawInFooter?:string;
}){
  const list=useRef<HTMLOListElement>(null);
  const {key}=useLocation();
  const round=useContext(RoundContext);
  const activate=useActivationGuard();
  const actions=deliveryActions(d);
  const reusable=onReuse && d.started && actions.canStart;
  useLayoutEffect(()=>{
    const target=origin;
    if(!target || target.key!==key || target.owner!==owner || target.delivery!==d.id || target.release!==d.releaseId)return;
    origin=undefined;
    const row=Array.from(list.current?.querySelectorAll("a")??[]).find(a=>a.dataset.submission===target.id);
    if(!row)return;
    row.focus({preventScroll:true});
    const scroll=row.closest(".rf-scroll")??window;
    scroll.scrollBy?.({top:row.getBoundingClientRect().top-target.top,behavior:"instant"});
    const reuse=target.reuse;
    if(reuse && reusable && d.history.some(h=>h.id===reuse))onReuse(reuse);
  },[key,owner,d,onReuse,reusable]);
  if(!d.history.length)return null;
  return <section ref={historyRef} className="cw-attempts" aria-label="提交记录" tabIndex={-1}>
    <h2>提交记录 <small>{d.history.length} 次</small></h2>
    <ol ref={list}>
      {d.history.map((item,index)=>{
        const attempt=d.history.length-index;
        const withdraw=withdrawInFooter!==item.id && actions.canWithdraw(item);
        return <li key={item.id}>
          <Link className="cw-attempt-link" data-submission={item.id}
            to={receiptUrl(d.id,item.id)}
            state={{fromReceiptButton:true,receiptOrigin:"task",historyKey:key,canReuse:!!reusable}}
            onClick={event=>{
              if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button!==0)return;
              // Opening a row starts a new gesture in the same navigation
              // slot. A previous return must not swallow the next draft tap.
              if(!(round?.acceptBack??activate)(event)){event.preventDefault();return;}
              origin={key,owner,delivery:d.id,release:d.releaseId,id:item.id,top:event.currentTarget.getBoundingClientRect().top};
            }}>
            <ReceiptText size={18} aria-hidden/>
            <strong>第 {attempt} 次提交</strong>
            <SubmissionStatus item={item}/>
            <time dateTime={item.created_at} title={new Date(item.created_at).toLocaleString()}>
              {new Date(item.created_at).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"})}
            </time>
            {d.task.mode==="workflow" && <small>{item.metrics?.runs==null?"工作流作品":item.metrics.runs+" 次运行"}</small>}
            <span>查看详情<ChevronRight size={16} aria-hidden/></span>
          </Link>
          {(reusable || withdraw) && <div className="cw-attempt-actions">
            {reusable && <Button size="32" disabled={busy} aria-label={"第 "+attempt+" 次提交用作草稿"}
              icon={<RotateCcw size={14} aria-hidden/>} onClick={()=>onReuse(item.id)}>用作草稿</Button>}
            {withdraw && <Button size="32" variant="ghost" disabled={busy} aria-label={"撤回提交 · 第 "+attempt+" 次"}
              onClick={()=>onWithdraw(item.id)}>撤回提交</Button>}
          </div>}
        </li>;
      })}
    </ol>
  </section>;
}
