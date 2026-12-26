import {resultField,validResultSettings} from "../practice/resultContract.js";
import { z } from "zod";
import { rubricSchema, withoutScores } from "./assessment.js";
import type { PracticeSettings, TaskExclusion } from "./model.js";
import { outputContractSchema, type OutputContract } from "../learningPoints/outputContract.js";

export const settingsSchema = z.object({
  submissionMode:z.enum(["definition","runs","proofs","results"]).optional(),
  resultFields:z.array(resultField).min(1).max(128).optional(),includeDefinition:z.boolean().optional(),
  guidance:z.object({
    source:z.enum(["preset","choose"]),
    criteria:z.array(z.object({id:z.string().min(1).max(150),name:z.string().trim().min(1).max(150),description:z.string().trim().max(1500)})).min(1).max(100)
      .refine(list=>new Set(list.map(x=>x.id)).size===list.length)
  }).optional(),rubric:rubricSchema.optional(),resource:z.string().max(12000).optional(),
  inputSchema:z.record(z.string(),z.json()).optional(),outputSchema:z.record(z.string(),z.json()).optional(),
  minimumRuns: z.number().int().min(0).max(12),
  cases: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        name: z.string().trim().min(1).max(120),
        description: z.string().max(1200).optional(),
        input: z.json(),expected:z.json().optional(),
      }),
    )
    .max(12).refine(cases=>new Set(cases.map(c=>c.id)).size===cases.length),
}).refine(settings=>settings.submissionMode==="definition"
  ? settings.minimumRuns===0
  : settings.submissionMode==="results" || settings.minimumRuns>0 && settings.cases.length>0).refine(validResultSettings);

type ReleaseSettings =
  | {valid:true; settings:PracticeSettings; outputContract?:OutputContract}
  | {valid:false; field:TaskExclusion["field"]; reason:string};

/** A definition may include optional rehearsal cases. In the other modes
 * coverage and the minimum number of independent runs are separate checks. */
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
  if(task.workflowTemplateId!=null && typeof task.workflowTemplateId!=="string")
    return {valid:false,field:"template",reason:"请核对起步工作流"};
  if(!task.workflowTemplateId?.trim() && (options.publicTemplate || settings?.guidance?.source!=="choose"))
    return {valid:false,field:"template",reason:options.publicTemplate ? "公开工作流实践需要选择起步模板" : "尚未选择起步工作流"};
  if(!settings){
    if((task.classPractice as PracticeSettings | undefined)?.submissionMode==="proofs")
      return {valid:false,field:"cases",reason:"仅交运行证明时至少要有一个有效案例。请核对案例名称、输入和最低运行次数（1 至 12 次）"};
    if((task.classPractice as PracticeSettings | undefined)?.submissionMode==="results")
      return {valid:false,field:"output",reason:"请选择有效的结果案例、字段和类型。请核对输出结构，移除重复或已删除的字段"};
    if(options.legacyImport && task.classPractice===undefined && !outputContract?.outputs.length && !outputContract?.references.length)
      return {valid:true,settings:{minimumRuns:0,cases:[]},outputContract};
    return {valid:false,field:"cases",reason:"请核对案例名称与标识。仅交定义时运行次数为 0，要求运行时请设置案例和 1 至 12 次运行"};
  }
  if(settings.submissionMode==="definition" && !settings.cases.length &&
    outputContract?.outputs.some(item=>item.type!=="workflow"))
    return {valid:false,field:"cases",reason:"保存运行输出需要至少一个练习案例"};
  if(settings.guidance && !settings.guidance.criteria.length)
    return {valid:false,field:"criteria",reason:"请填写任务要求"};
  return {valid:true,settings,outputContract};
}
