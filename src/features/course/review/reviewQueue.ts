import {satisfiesReceipt} from "@/shared/learning/assignmentCompletion";
export type ReviewItem={id:string;status:string;revision?:string|number};
export function filterReviews<T extends ReviewItem>(rows:readonly T[],query:URLSearchParams) {
  const status=query.has("pending")?"submitted":query.get("status")??"";
  const version=query.get("version")??"";
  const receipt=query.get("receipt")??"";
  const visible=rows.filter(row=>(!version||String(row.revision)===version)
    &&(!receipt||row.id===receipt)&&(!status||row.status===status));
  return {status,version,visible,total:visible.length,
    submitted:visible.filter(row=>satisfiesReceipt(row.status,false,"submitted")).length,
    accepted:visible.filter(row=>satisfiesReceipt(row.status,false,"accepted")).length,
    pending:visible.filter(row=>row.status==="submitted").length};
}
