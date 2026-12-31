import {useSearchParams} from "react-router-dom";
import {useEffect,useId,useRef,useState} from "react";
import {ApiResponseError} from "@/shared/api/apiClient";
import {reviewDecision,type ReviewCriterion} from "@/shared/learning/reviewDecision";
import {assignmentReviewCriteria,type AssignmentFeedback} from "@/shared/learning/assignmentAttempt";
import "./review.css";
import type {ReviewItem} from "./reviewQueue";

export function ReviewStatus({value,includeMissing=false}:{value:string;includeMissing?:boolean}) {
  const [query,setQuery]=useSearchParams();
  return <label className="ct-status-filter">提交状态<select value={value} onChange={event=>{
    const next=new URLSearchParams(query);
    for(const field of ["pending","pick","receipt"])next.delete(field);
    if(event.target.value)next.set("status",event.target.value);else next.delete("status");
    setQuery(next,{replace:true});
  }}>
    <option value="">全部状态</option><option value="submitted">待批阅</option>
    <option value="accepted">已通过</option><option value="needs_revision">需修改</option>
    {includeMissing&&<option value="none">未提交</option>}
  </select></label>;
}

export function ReviewCounts({queue}:{queue:{visible:ReviewItem[];total:number;submitted:number;accepted:number;pending:number}}) {
  return <dl aria-label="当前筛选下的有效提交" className="cw-metrics cw-roster-counts">
    <div><dt>筛选结果</dt><dd>{queue.total}</dd></div>
    <div><dt>已交</dt><dd>{queue.submitted}</dd></div>
    <div><dt>已通过</dt><dd>{queue.accepted}</dd></div>
    <div><dt>待批阅</dt><dd>{queue.pending}</dd></div>
  </dl>;
}

/** Losing the acknowledgment does not tell us whether the decision was saved. */
export function reviewSaveError(cause:unknown){
  if(cause instanceof TypeError || cause instanceof ApiResponseError ||
    (cause instanceof DOMException && ["AbortError","TimeoutError","NetworkError"].includes(cause.name)))
    return "未收到保存结果。请检查网络，保持本次评价内容不变后重试。";
  return cause instanceof Error?cause.message:"评价未保存，请重试。";
}

type Judgment={result:string;note:string};
type GradeDraft={feedback:string;judgments:Record<number,Judgment>};
export function useGradeDraft(actor:string,id:string) {
  const fieldId=useId();
  const draftKey = "eduflow-review:" + actor + ":" + id;
  const lastRequest=useRef<{key:string;requestId:string}|undefined>(undefined);
  const [draft,setDraft]=useState<GradeDraft>(()=>{
    try{
      const raw=JSON.parse(sessionStorage.getItem(draftKey)??"null");
      if(typeof raw?.feedback==="string" && raw.judgments && typeof raw.judgments==="object")return raw;
    }catch{ /* Tab storage is optional. */ }
    return {feedback:"",judgments:{}};
  });
  useEffect(()=>{
    try{
      if(draft.feedback||Object.keys(draft.judgments).length)sessionStorage.setItem(draftKey,JSON.stringify(draft));
      else sessionStorage.removeItem(draftKey);
    }catch{ /* Keep feedback in this form. */ }
  },[draft,draftKey]);
  function update(index:number,changes:Partial<Judgment>){
    setDraft(p=>({...p,judgments:{...p.judgments,[index]:{...(p.judgments[index]??{result:"",note:""}),...changes}}}));
  }
  function requestId(payload:unknown){
    const key=JSON.stringify([draftKey,payload]);
    if(lastRequest.current?.key!==key)lastRequest.current={key,requestId:crypto.randomUUID()};
    return lastRequest.current.requestId;
  }
  function decision(criteria:ReviewCriterion[]=[]){
    return reviewDecision(criteria,criteria.map((criterion,index)=>{
      const item=draft.judgments[index];
      return {...criterion,index,passed:item?.result==="达到"?true:item?.result==="需修改"?false:undefined,evidence:item?.note};
    }));
  }
  return {draft,setDraft,update,decision,requestId,fieldId,clear:()=>{
    lastRequest.current=undefined;
    try{sessionStorage.removeItem(draftKey);}catch{/* No tab storage. */}
    setDraft({feedback:"",judgments:{}});
  }};
}

export function ReviewFeedback({feedback}:{feedback?:AssignmentFeedback}){
  const items=assignmentReviewCriteria(feedback);
  if(!items.length)return null;
  return <section aria-label="分项反馈"><h3>分项反馈</h3>
    <ol>{items.map((item,index)=><li key={index}>
      <strong>{item.criterion} · {item.passed?"达到":"需修改"}</strong><p>{item.reason}</p>
    </li>)}</ol>
  </section>;
}

export function ReviewSave({decision,busy,disabled,onClick,platform=false}:{
  decision:ReturnType<typeof reviewDecision>;busy:boolean;disabled?:boolean;onClick?():void;platform?:boolean;
}){
  return <button className={platform?"ef-ui-btn ef-ui-btn--primary":"cw-primary"} type={onClick?"button":"submit"}
    disabled={busy || disabled || !decision} onClick={onClick}>
    {busy?"保存中…":!decision?"请完成全部分项判定和依据":decision.status==="needs_revision"?"退回修改":
      platform?"通过并保存分项评价":"通过作业"}
  </button>;
}

export function ReviewCriteria({criteria,form,required=false,editable=true,requireFeedback=false}:{
  criteria:readonly string[];form:ReturnType<typeof useGradeDraft>;required?:boolean;editable?:boolean;requireFeedback?:boolean;
}) {
  const gaps=criteria.flatMap((_,index)=>{
    const item=form.draft.judgments[index];
    return [
      ...(!item?.result?[{id:form.fieldId+"-result-"+index,label:"第 "+(index+1)+" 项判定"}]:[]),
      ...(!item?.note?.trim()?[{id:form.fieldId+"-note-"+index,label:"第 "+(index+1)+" 项依据"}]:[]),
    ];
  });
  if(requireFeedback && !form.draft.feedback.trim())gaps.push({id:form.fieldId+"-feedback",label:"教师总评"});
  return <>
    {editable && required && <>
      <p>请逐项判定并填写依据{requireFeedback ? "，再填写教师总评":""}。全部达到后可通过，任一项需修改则退回。</p>
      <div className="cw-review-gaps" role="status">
        {gaps.length ? <>还需填写 · {gaps.map(item=><a key={item.id} href={"#"+item.id} onClick={event=>{
          event.preventDefault();
          const field=document.getElementById(item.id);
          field?.focus({preventScroll:true});
          field?.scrollIntoView?.({block:"center"});
        }}>{item.label}</a>)}</> : "已填完所有必填项，请核对后保存。"}
      </div>
    </>}
    <ul>{criteria.map((criterion,index)=>{
    const judgment=form.draft.judgments[index];
    return <li key={index}>{criterion}
      {editable&&<div className="cw-criterion">
        <label>判定<select id={form.fieldId+"-result-"+index} value={judgment?.result??""} required={required}
          onChange={e=>form.update(index,{result:e.target.value})}>
          <option value="">未评</option><option>达到</option><option>需修改</option>
        </select></label>
        <label>作品位置或待补原因<textarea id={form.fieldId+"-note-"+index} value={judgment?.note??""} maxLength={required?2000:500}
          required={required} onChange={e=>form.update(index,{note:e.target.value})}/></label>
      </div>}
    </li>;
  })}</ul></>;
}

export function ReviewQueueControls({queue,includeMissing=false,children}:{
  queue:ReturnType<typeof import("./reviewQueue").filterReviews>;includeMissing?:boolean;children?:React.ReactNode;
}){
  const [query,setQuery]=useSearchParams();
  return <>
    <div className="cw-roster-filters">
      {children}
      <ReviewStatus value={queue.status} includeMissing={includeMissing}/>
      {queue.receipt!==null && <button type="button" onClick={()=>{
        const next=new URLSearchParams(query);next.delete("receipt");next.delete("pick");setQuery(next,{replace:true});
      }}>清除指定回执</button>}
    </div>
    <ReviewCounts queue={queue}/>
    <small>以上计数仅限当前筛选。历史版本可回看，不重复计入已交、已通过和待批阅。</small>
    {!queue.total&&<p role="status">{queue.receipt!==null?"未找到符合当前范围的指定回执。":"当前筛选下没有提交。"}</p>}
  </>;
}

/** Permissions and history are determined for this receipt by the API. */
export function ReviewState({review}:{review?:ReviewItem["review"]}){
  if(!review)return <p role="alert">未能核对批阅权限，请重新读取。</p>;
  return <>
    <p>{review.current?"当前有效":"历史提交"} · {review.canGrade?"可批阅":review.canSupplement?"可补充证明":"只读"}</p>
    {review.readOnlyReason && <p>{review.readOnlyReason}</p>}
  </>;
}

export function ReviewRecord({review,title,version,submittedAt,criteria,children}:{
  review?:ReviewItem["review"];title?:string;version?:string|number;submittedAt?:string;criteria?:string[];children?:React.ReactNode;
}){
  return <section aria-label="原题面与批阅状态">
    <h3>{title||"未记录原题面"}{version!=null && " · 题面 "+version}</h3>
    {submittedAt && <time dateTime={submittedAt}>{new Date(submittedAt).toLocaleString()}</time>}
    <ReviewState review={review}/>
    {children}
    {!!criteria?.length && <><h4>提交时的验收标准</h4><ol>{criteria.map((line,i)=><li key={i}>{line}</li>)}</ol></>}
  </section>;
}
