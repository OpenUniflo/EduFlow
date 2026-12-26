export type CompletionCriterion="submitted"|"accepted";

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

/** The old completed state has no review proof. Honor it only for legacy settings. */
export function meetsAssignmentRequirement(status:string|undefined,criterion?:CompletionCriterion) {
  return (!criterion && status==="completed") || satisfiesReceipt(status,false,criterion??"accepted");
}
