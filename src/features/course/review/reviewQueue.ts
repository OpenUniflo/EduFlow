import {satisfiesReceipt} from "@/shared/learning/assignmentCompletion";
import type {ReceiptReview} from "@/shared/learning/practiceLifecycle";

export type ReviewItem={id:string;status:string;revision?:string|number;review?:ReceiptReview};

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
