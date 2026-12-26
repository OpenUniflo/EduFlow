import {validClassCriteria,validWorkCriteria} from "./reviewDecision.js";

/** Authorization comes first. History is immutable, including after withdrawal. */
export function practiceLifecycle(status?:string,reason?:string|null) {
  const complete=status==="accepted"||status==="completed";
  const started=status==="started"||status==="in-progress"||status==="needs_revision";
  const viewOnly=complete||status==="submitted"||status==="unverified";
  return {
    complete,viewOnly,
    canStart:!reason && (started||!status||status==="not_started"||status==="not-started"),
    canSubmit:!reason && started,
    canWithdraw: (row:{withdrawn?:boolean;withdrawnAt?:string|null;withdrawn_at?:string|null})=>
      !(row.withdrawn || row.withdrawnAt || row.withdrawn_at),
  };
}

export function deliveryActions(d:{latest?:{status?:string}|null;started:boolean;blocked?:string|null}) {
  return practiceLifecycle(d.latest?.status??(d.started?"started":"not_started"),d.blocked);
}

export const practiceConflict={
  key:"同一次提交的内容或引用已改变，请核对原记录后重新提交。",
  withdrawn:"这次提交已撤回，请重新提交。",
  submitted:"已有待批阅或已通过的提交，请查看原记录。",
  start:"请先开始任务，再提交作品。",
} as const;

/** Call only after verifying the teacher's current access to the original scope. */
export function reviewAccess(withdrawnAt: unknown, current: boolean, submitted: boolean) {
  if (withdrawnAt) return "audit";
  return current && submitted ? "grade" : "history";
}

export function submittedRun<T extends {runId:string}>(runs:readonly T[]|undefined, requested:string|null) {
  return requested === null ? runs?.[0] : runs?.find(item=>item.runId===requested);
}

export type ReviewScope="platform"|"action"|"invitation"|"class";
export type ReceiptReview=ReturnType<typeof receiptReview>;

/** Only call after checking access to the original scope. A missing rubric
 * prevents a decision, not an authorized historical read. Supplemental proof
 * is a separate operation on the current, already decided result. */
export function receiptReview(input:{
  scope:ReviewScope;current:boolean;withdrawnAt?:unknown;status:string;
  hasQuestion:boolean;criteria:unknown;resultAvailable:boolean;
  standardsAvailable?:boolean;termsChanged?:boolean;
}){
  const current=input.current && !input.withdrawnAt;
  const access=reviewAccess(input.withdrawnAt,current,input.status==="submitted");
  const hasCriteria=input.scope==="class"?validClassCriteria(input.criteria):validWorkCriteria(input.criteria);
  const missing:string[]=[];
  if(!input.hasQuestion)missing.push("原题面");
  if(!hasCriteria)missing.push("原验收标准");
  if(!input.resultAvailable)missing.push("评价版本");
  const canGrade=access==="grade" && !missing.length;
  const canSupplement=current && !missing.length && !input.termsChanged && !!input.standardsAvailable &&
    (input.scope==="platform" || input.scope==="action") &&
    (input.status==="accepted" || input.status==="needs_revision");
  const readOnlyReason=canGrade || canSupplement?undefined:[
    missing.length?"缺少"+missing.join("、")+"。":"",
    access==="audit"?"此提交已撤回。":!current?"此版本仅供查阅。":
      input.status!=="submitted"?"本次提交已评价，不可再次批阅。":"暂时只能查看。",
  ].join("");
  return {scope:input.scope,current,access:access==="audit"?"audit" as const:canGrade?"grade" as const:"history" as const,
    canGrade,canSupplement,missing,readOnlyReason};
}
