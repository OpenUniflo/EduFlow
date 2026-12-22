export type CompletionCriterion="submitted"|"accepted";

export function completionCriterion(value:unknown):CompletionCriterion|undefined {
  return value==="submitted" || value==="accepted" ? value : undefined;
}

export function satisfiesReceipt(status:string|undefined,withdrawn:boolean,criterion:CompletionCriterion) {
  return !withdrawn && (status==="accepted" || (criterion==="submitted" && status==="submitted"));
}

/** The old completed state has no review proof. Honor it only for legacy settings. */
export function meetsAssignmentRequirement(status:string|undefined,criterion?:CompletionCriterion) {
  return (!criterion && status==="completed") || satisfiesReceipt(status,false,criterion??"accepted");
}
