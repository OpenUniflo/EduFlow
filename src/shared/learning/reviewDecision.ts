import {z} from "zod";

export type ReviewCriterion={rubric:string;criterionId?:string;version?:number};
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
  if(!criteria?.length || !entries.success || entries.data.length!==criteria.length)return;
  if(entries.data.some((item,index)=>{
    const original=criteria[index];
    return item.index!==index || !original?.rubric?.trim() || item.rubric!==original.rubric ||
      item.criterionId!==original.criterionId || item.version!==original.version;
  }))return;
  const status=entries.data.every(item=>item.passed)?"accepted" as const:"needs_revision" as const;
  return {status,judgments:entries.data};
}
