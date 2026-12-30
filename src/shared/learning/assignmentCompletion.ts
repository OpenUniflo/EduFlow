export type CompletionCriterion="submitted"|"accepted";

/** The resolved rule belongs to a single issued task. Keep the reason for a
 * missing decision so no downstream projection can apply a channel default. */
export type CompletionRule = {
  source:"explicit"|"edition"|"legacy-class"|"legacy-platform"|"unknown"|"conflict";
  criterion?:CompletionCriterion;
};

// Apply the default only to a task known to be new, before publication.
export const DEFAULT_PRACTICE_CRITERION = "submitted" as const;

export function completionCriterion(value:unknown):CompletionCriterion|undefined {
  return value==="submitted" || value==="accepted" ? value : undefined;
}

/** Facts passed together must describe one task in one edition or delivery.
 * An explicit but malformed value, or incompatible frozen values, needs review. */
export function resolveCompletionCriterion(values:readonly unknown[]){
  let criterion:CompletionCriterion|undefined;
  for(const value of values){
    if(value==null)continue;
    const next=completionCriterion(value);
    if(!next || (criterion && criterion!==next))return {source:"conflict" as const,criterion:undefined};
    criterion=next;
  }
  return {source:criterion?"explicit" as const:"unknown" as const,criterion};
}

export function completionLabel(criterion:unknown){
  return criterion==="accepted"?"评价通过后完成":criterion==="submitted"?"有效提交即完成":"完成条件待核对";
}

/** Only a persisted PerformanceResult maps to a receipt status. An AI job's
 * failure, handoff and retry state describe execution, never the result. */
export function practiceOutcomeStatus(outcome:"passed"|"failed"):"accepted"|"needs_revision";
export function practiceOutcomeStatus(outcome:unknown):"accepted"|"needs_revision"|"submitted"|undefined;
export function practiceOutcomeStatus(outcome:unknown) {
  return outcome==="passed"?"accepted":outcome==="failed"?"needs_revision":outcome==="pending"?"submitted":undefined;
}

export function satisfiesReceipt(status:string|undefined,withdrawn:boolean,criterion:CompletionCriterion) {
  return !withdrawn && (status==="accepted" || (criterion==="submitted" && status==="submitted"));
}

/** A receipt can prove submission even when the recorded acceptance lacks
 * its required review evidence. Dates are never inferred from one another. */
export function practiceReceiptFacts(receipt:{
  status?:string; withdrawn?:boolean; submittedAt?:number; acceptedAt?:number;
},rule:CompletionRule,requireReviewTime:boolean) {
  const submitted=satisfiesReceipt(receipt.status,!!receipt.withdrawn,"submitted");
  const reviewed=Number.isSafeInteger(receipt.acceptedAt) && receipt.acceptedAt!>=0;
  const missingReview=submitted && receipt.status==="accepted" && requireReviewTime && !reviewed;
  const accepted=!!rule.criterion && submitted && receipt.status==="accepted" && !missingReview;
  return {...receipt,rule,submitted,accepted,missingReview,
    complete:rule.criterion==="submitted" ? submitted : accepted,
    unverified:!rule.criterion || (rule.criterion==="accepted" && missingReview)};
}

/** The old completed state has no review proof. Honor it only for legacy settings. */
export function meetsAssignmentRequirement(status:string|undefined,criterion?:CompletionCriterion) {
  return (!criterion && status==="completed") || satisfiesReceipt(status,false,criterion??"accepted");
}

/** No date or approval may be borrowed from another attempt. The reader
 * supplies only the latest non-withdrawn receipt and its latest result. */
export type PlatformPracticeEvidence={
  revision:string;task_term?:string|null;attempt_term?:string|null;
  original_platform:boolean;matched:boolean;attempt_present:boolean;
  result_outcome?:string|null;submitted_at?:string|null;reviewed_at?:string|null;
  state_status:string;state_updated_at?:string|null;
};

/** An effective return can permit revision without proving completion.
 * The server must also verify the selected original prompt and rubric. */
export function needsOriginalForRetry(row:PlatformPracticeEvidence){
  return row.matched && row.attempt_present && row.state_status==="needs_revision" &&
    row.result_outcome==="failed" && !row.original_platform && row.task_term==null && row.attempt_term==null;
}

export function platformReceiptFacts(row:PlatformPracticeEvidence,originalVerified=false) {
  const explicit=resolveCompletionCriterion([row.task_term,row.attempt_term]);
  const completion:CompletionRule=explicit.source==="unknown" && row.original_platform
    ? {source:"legacy-platform",criterion:"accepted"} : explicit;
  const unverified={status:"unverified" as const,completion,submitted_at:null,accepted_at:null};
  if(!completion.criterion){
    if(originalVerified && needsOriginalForRetry(row))return {...unverified,status:"needs_revision" as const};
    return unverified;
  }
  if(row.state_status==="completed" && !row.attempt_present && completion.source==="legacy-platform")
    return {...unverified,status:"completed" as const};
  const status=practiceOutcomeStatus(row.result_outcome);
  if(!row.matched || !row.attempt_present || !status || row.state_status!==status)
    return {...unverified,completion:{source:"unknown" as const}};
  const facts=practiceReceiptFacts({status},completion,false);
  return {status,completion,submitted_at:row.submitted_at??null,accepted_at:facts.accepted?row.reviewed_at??null:null};
}

/** The catalog and progress load independently. A late reply from another
 * edition cannot complete a new task or unlock its hard dependents. */
export function practiceStatus<S extends string>(state:{status?:S;revision?:string;completion?:CompletionRule}|undefined,revision?:string,defined?:unknown){
  if(state?.revision && revision && state.revision!==revision)return "unverified" as const;
  if(state?.completion && resolveCompletionCriterion([defined,state.completion.criterion]).source==="conflict")return "unverified" as const;
  return state?.status;
}

/** A legacy completion is historical credit only. A version-scoped result
 * may supply a missing explicit term but cannot replace an incompatible one. */
export function practiceCriterion(defined:unknown,state?:{status?:string;completion?:CompletionRule}){
  if(state?.status==="completed")return;
  if(state?.completion && !state.completion.criterion)return;
  return resolveCompletionCriterion([defined,state?.completion?.criterion]).criterion;
}
