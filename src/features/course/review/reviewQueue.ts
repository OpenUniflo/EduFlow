import {satisfiesReceipt} from "@/shared/learning/assignmentCompletion";
import type {ReceiptReview} from "@/shared/learning/practiceLifecycle";

export type ReviewItem={id:string;status:string;revision?:string|number;review?:ReceiptReview};

/** Old multi-queue links may carry another queue's selection. A historical
 * receipt can be read by exact ID only. Never use it to select a class row. */
export function reviewDestination(query: URLSearchParams) {
  const sources = query.getAll("source");
  const legacy = sources.some(source => source !== "class");
  if (legacy && query.has("receipt")) {
    const receipts = query.getAll("receipt");
    const exact = sources.length === 1 && ["platform","invited"].includes(sources[0])
      && receipts.length === 1 && receipts[0].trim() === receipts[0];
    return {kind:"history" as const, attemptId:exact ? receipts[0] : ""};
  }
  const filters = ["classFilters","platformFilters","invitedFilters"];
  if (!sources.length && !filters.some(name => query.has(name))) return {kind:"class" as const};
  const next = legacy ? new URLSearchParams() : new URLSearchParams(query);
  if (legacy && query.getAll("classFilters").length === 1) {
    const saved = new URLSearchParams(query.get("classFilters")!);
    for (const field of ["course","node","task","group","status","version","receipt","pick","pending"]) {
      if (saved.has(field)) next.set(field, saved.get(field)!);
    }
  }
  for (const name of ["source", ...filters]) next.delete(name);
  return {kind:"redirect" as const, search:next.toString()};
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
