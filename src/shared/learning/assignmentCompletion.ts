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
