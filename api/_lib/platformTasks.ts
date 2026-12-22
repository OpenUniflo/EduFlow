import {z} from "zod";
import {settingsSchema} from "./classPractice.js";
import {ApiError} from "./http.js";
import {assertSubmissionSafe} from "../../src/shared/learning/submissionPrivacy.js";
import {withoutScores} from "../../src/features/course/classroom/assessment.js";
import {compileOutputBindings,outputContractSchema} from "../../src/features/course/learningPoints/outputContract.js";
import {validateReleasePlan} from "../../src/features/course/learningPoints/dependencies.js";

const id=z.string().min(1);
const schema=z.object({
  assignments:z.array(z.object({
    id,mode:z.enum(["workflow","instruction"]),workflowTemplateId:id.nullish(),
    pointPlacement:z.strictObject({nodeId:id,required:z.boolean()}).optional(),
    completionCriterion:z.enum(["submitted","accepted"]).optional(),
    classPractice:settingsSchema.optional(),outputContract:outputContractSchema.optional(),
  })).default([]),
  assignmentCoverages:z.array(z.object({assignmentId:id,nodeId:id,required:z.boolean()})).default([]),
  curriculumCoverages:z.array(z.object({nodeId:id})),
});

// Build a learner-safe projection from the saved draft, never from publish request fields.
export function platformTasks(runtime:unknown) {
  const parsed=schema.safeParse(runtime);
  const invalid=()=>new ApiError(422,"invalid_task_settings","请核对任务位置、工作流模板、案例、完成条件和输出引用。");
  if(!parsed.success)throw invalid();
  const {assignments,assignmentCoverages,curriculumCoverages}=parsed.data;
  const points=new Set(curriculumCoverages.map(row=>row.nodeId));
  const operations=assignments.map(task=>{
    const links=assignmentCoverages.filter(c=>c.assignmentId===task.id);
    if(task.pointPlacement && (links.length || !points.has(task.pointPlacement.nodeId)))throw invalid();
    if(task.mode==="instruction" && task.classPractice)throw invalid();
    if(task.mode==="workflow" && !task.workflowTemplateId)
      throw new ApiError(422,"public_template_required","公开工作流实训需要选择起步模板。");
    if(task.mode==="workflow" && (task.classPractice || task.outputContract &&
      (task.outputContract.outputs.length || task.outputContract.references.length))){
      const cases=task.classPractice?.cases;
      if(!cases?.length || new Set(cases.map(c=>c.id)).size!==cases.length)throw invalid();
    }
    return {id:"run:"+task.id,kind:"run" as const,pointId:task.pointPlacement?.nodeId??links[0]?.nodeId??"",
      required:task.pointPlacement?.required??links.some(c=>c.required),after:[]};
  });
  const ports=compileOutputBindings(assignments.map(t=>({...t,...t.classPractice})));
  if(ports.issues.size || validateReleasePlan({...ports,operations,prerequisites:[]}).length) throw invalid();
  const rows=assignments.map(({id,completionCriterion,outputContract,pointPlacement,classPractice})=>{
    const settings=classPractice && withoutScores(classPractice);
    return {id,completionCriterion,outputContract,pointPlacement,
      practice:settings && {...settings,cases:settings.cases.map(({id,name,description,input})=>({id,name,description,input}))}};
  });
  try {for(const item of rows)assertSubmissionSafe(item);} catch {throw invalid();}
  return rows;
}
