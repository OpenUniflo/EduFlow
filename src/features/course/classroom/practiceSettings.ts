import { z } from "zod";
import { rubricSchema, withoutScores } from "./assessment.js";
import type { PracticeSettings, TaskExclusion } from "./model.js";
import { outputContractSchema, type OutputContract } from "../learningPoints/outputContract.js";

export const settingsSchema = z.object({
  submissionMode:z.literal("runs").optional(),
  guidance:z.object({
    source:z.enum(["preset","choose"]),
    criteria:z.array(z.object({id:z.string().min(1).max(150),name:z.string().trim().min(1).max(150),description:z.string().trim().max(1500)})).min(1).max(100)
      .refine(list=>new Set(list.map(x=>x.id)).size===list.length)
  }).optional(),rubric:rubricSchema.optional(),resource:z.string().max(12000).optional(),
  inputSchema:z.record(z.string(),z.json()).optional(),outputSchema:z.record(z.string(),z.json()).optional(),
  minimumRuns: z.number().int().min(1).max(12),
  cases: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        name: z.string().trim().min(1).max(120),
        description: z.string().max(1200).optional(),
        input: z.json(),expected:z.json().optional(),
      }),
    )
    .min(1)
    .max(12).refine(cases=>new Set(cases.map(c=>c.id)).size===cases.length),
});

type ReleaseSettings =
  | {valid:true; settings:PracticeSettings; outputContract?:OutputContract}
  | {valid:false; field:TaskExclusion["field"]; reason:string};

/** Shared by the release builder, standalone platform import and simulation.
 * A case is required once. The independent run threshold may require repeats. */
export function practiceSettings(task:{
  mode:string; workflowTemplateId?:string|null; classPractice?:unknown; outputContract?:unknown;
}, options:{publicTemplate?:boolean;legacyImport?:boolean}={}):ReleaseSettings {
  const contract=outputContractSchema.optional().safeParse(task.outputContract);
  if(!contract.success)return {valid:false,field:"output",reason:"请核对保留输出及引用设置"};
  const outputContract=contract.data;
  if(task.mode==="instruction"){
    // A draft switched back to a written task may still carry old workflow options.
    return {valid:true,settings:{minimumRuns:0,cases:[]},outputContract};
  }
  if(task.mode!=="workflow")return {valid:false,field:"type",reason:"请核对实践类型"};
  const parsed=settingsSchema.safeParse(task.classPractice);
  const settings=parsed.success ? withoutScores(parsed.data) : undefined;
  if(!task.workflowTemplateId?.trim() && (options.publicTemplate || settings?.guidance?.source!=="choose"))
    return {valid:false,field:"template",reason:options.publicTemplate ? "公开工作流实践需要选择起步模板" : "尚未选择起步工作流"};
  if(!settings){
    if(options.legacyImport && task.classPractice===undefined && !outputContract?.outputs.length && !outputContract?.references.length)
      return {valid:true,settings:{minimumRuns:0,cases:[]},outputContract};
    return {valid:false,field:"cases",reason:"请补全案例名称，确保案例标识不重复，并设置 1 至 12 次运行"};
  }
  if(settings.guidance && !settings.guidance.criteria.length)
    return {valid:false,field:"criteria",reason:"请填写任务要求"};
  return {valid:true,settings,outputContract};
}
