import {satisfiesReceipt} from "@/shared/learning/assignmentCompletion";
import type {ReceiptReview} from "@/shared/learning/practiceLifecycle";

export type ReviewItem={id:string;status:string;revision?:string|number;review?:ReceiptReview};

export function reviewScope(query:URLSearchParams) {
  const source=query.get("source");
  return source==="platform"||source==="invited"?source:"class";
}

type ReviewScope=ReturnType<typeof reviewScope>;
const context=["course","task","node","pending","status"];
const selection=["group","version","receipt","pick"];

// Keep inactive filters in the link for reloads and new tabs. Only the active
// scope's own selection may narrow its authorized queue.
export function reviewScopeSearch(query:URLSearchParams,target:ReviewScope) {
  const current=reviewScope(query);
  if(target===current)return query.toString();
  const next=new URLSearchParams(query);
  const saved=new URLSearchParams();
  const resume=query.get(target+"Filters");
  const previous=resume===null?null:new URLSearchParams(resume);
  for(const field of [...context,...selection]){
    const value=query.get(field);
    const classOnly=field==="group"||field==="pick";
    if(value!==null && (!classOnly||current==="class"))saved.set(field,value);
    const restored=previous?previous.get(field):context.includes(field)?value:null;
    if(restored===null || (target!=="class" && (classOnly || (field==="status" && restored==="none"))))
      next.delete(field);
    else next.set(field,restored);
  }
  next.delete(target+"Filters");
  if(saved.size)next.set(current+"Filters",saved.toString());
  else next.delete(current+"Filters");
  if(target==="class")next.delete("source");else next.set("source",target);
  return next.toString();
}

export function reviewStatusLabel(status:string|undefined,review:ReceiptReview|undefined,fallback:string) {
  return status==="submitted"?(review?.canGrade?"待批阅":"已提交 · 只读"):fallback;
}

/** Versions stay addressable but never increase the effective receipt counts.
 * An explicit empty, invalid or out-of-scope selection yields no item. */
export function filterReviews<T extends ReviewItem>(rows:readonly T[],query:URLSearchParams) {
  const status=query.has("pending")?"submitted":query.get("status")??"";
  const version=query.get("version")??"";
  const receipt=query.get("receipt");
  const visible=rows.filter(row=>(!version||String(row.revision)===version)
    &&(receipt===null?(row.review?.current!==false||!!version):!!receipt && row.id===receipt)
    &&(!status||(status==="submitted"?row.review?.canGrade===true:row.status===status)));
  const effective=visible.filter(row=>row.review?.current);
  return {status,version,receipt,visible,total:visible.length,
    submitted:effective.filter(row=>satisfiesReceipt(row.status,false,"submitted")).length,
    accepted:effective.filter(row=>satisfiesReceipt(row.status,false,"accepted")).length,
    pending:effective.filter(row=>row.review?.canGrade).length};
}
