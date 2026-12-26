import {z} from "zod";

export type ReviewCriterion={rubric:string;criterionId?:string;version?:number};

export function reviewText(value:unknown):value is string{
  return typeof value==="string" && !!value.trim();
}
const label=z.string().refine(reviewText);
const workCriteria=z.array(z.union([
  z.strictObject({rubric:label}),
  z.strictObject({rubric:label,criterionId:label,version:z.number().int().positive().max(2147483647)}),
])).min(1).max(100);

// Never discard just the malformed items. A partial rubric cannot support a decision.
export function validWorkCriteria(value:unknown):value is ReviewCriterion[]{
  return workCriteria.safeParse(value).success;
}
export function validClassCriteria(value:unknown):value is string[]{
  return Array.isArray(value) && value.length>0 && value.length<=100 && value.every(reviewText);
}
const judgment=z.strictObject({
  index:z.number().int().nonnegative(),rubric:z.string().min(1),
  criterionId:z.string().min(1).optional(),version:z.number().int().positive().optional(),
  passed:z.boolean(),evidence:z.string().trim().min(1).max(2000),
});
export type ReviewJudgment=z.infer<typeof judgment>;
const judgments=z.array(judgment).min(1).max(100);

/** Match by original position and identity. Two requirements may have the same label.
 * Callers supply only item judgments. Neither a score nor an overall choice is accepted. */
export function reviewDecision(criteria:readonly ReviewCriterion[]|undefined,submitted:unknown){
  const entries=judgments.safeParse(submitted);
  if(!validWorkCriteria(criteria) || !entries.success || entries.data.length!==criteria.length)return;
  if(entries.data.some((item,index)=>{
    const original=criteria[index];
    return item.index!==index || item.rubric!==original.rubric ||
      item.criterionId!==original.criterionId || item.version!==original.version;
  }))return;
  const status=entries.data.every(item=>item.passed)?"accepted" as const:"needs_revision" as const;
  return {status,judgments:entries.data};
}
