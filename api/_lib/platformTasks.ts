import { DEFAULT_PRACTICE_CRITERION, type CompletionCriterion } from "../../src/shared/learning/assignmentCompletion.js";
import type { ClassCourseMap } from "../../src/features/course/classroom/courseMap";
import {z} from "zod";
import {settingsSchema} from "./classPractice.js";
import {ApiError} from "./http.js";
import {assertSubmissionSafe} from "../../src/shared/learning/submissionPrivacy.js";
import {withoutScores} from "../../src/features/course/classroom/assessment.js";
import {outputContractSchema} from "../../src/features/course/learningPoints/outputContract.js";
import {positionIssues} from "../../src/features/course/classroom/courseRelease.js";
import {releaseIssueMessage} from "../../src/features/course/learningPoints/dependencies.js";

const id=z.string().min(1);
export const releaseRelations=z.array(z.object({
    id:id.optional(), reason:z.string().optional(), source:id, target:id, strength:z.enum(["hard","soft"]),
    condition:z.discriminatedUnion("kind",[
      z.strictObject({kind:z.literal("completed")}), z.strictObject({kind:z.literal("mastered")}),
      z.strictObject({kind:z.literal("accepted"),taskId:id}),
    ]).optional(),
  }));
const criterion=z.enum(["submitted","accepted"]);
const draftTasks=z.object({assignments:z.array(z.object({
  id, completionCriterion:criterion.optional(), pointPlacement:z.unknown().optional(),
})).optional()});

// Save the decision in both draft representations before the release digest
// and the SQL comparison with the locked draft. Never infer it on historical reads.
export function pinDraftCriteria(payload:{state:unknown;previewRuntime:unknown}, previous:unknown,
  published?:ClassCourseMap, firstDraft=false) {
  const invalid=()=>new ApiError(422,"draft_practice_criterion","请核对任务的完成标准后重新保存课程。");
  function tasks(value:unknown) {
    const result=draftTasks.safeParse(value);
    if(!result.success)throw invalid();
    return result.data.assignments??[];
  }
  const saved=previous as {state?:unknown;previewRuntime?:unknown}|undefined;
  const prior=new Map<string,CompletionCriterion|undefined>();
  for(const chapter of published?.chapters??[]) for(const node of chapter.nodes) for(const task of node.tasks) {
    if(prior.get(task.id)!=="accepted") prior.set(task.id,task.completionCriterion);
  }
  for(const part of [saved?.state,saved?.previewRuntime]) {
    if(!part)continue;
    for(const task of tasks(part)) {
      if(task.completionCriterion || !prior.has(task.id))prior.set(task.id,task.completionCriterion);
    }
  }
  const criteria=new Map<string,CompletionCriterion>();
  const state=tasks(payload.state);
  const runtime=tasks(payload.previewRuntime);
  const combined=[...state,...runtime];
  for(const task of combined) {
    if(!task.completionCriterion)continue;
    const other=criteria.get(task.id);
    if(other && other!==task.completionCriterion)throw invalid();
    criteria.set(task.id,task.completionCriterion);
  }
  const authored=new Set(state.map(task=>task.id));
  for(const task of combined) {
    if(criteria.has(task.id))continue;
    const pinned=prior.get(task.id);
    if(pinned)criteria.set(task.id,pinned);
    // Placement-only tasks are new to Plan C. An unmarked coverage imported
    // from a legacy curriculum must not silently switch to submission credit.
    else if(task.pointPlacement ||
      (authored.has(task.id) && !prior.has(task.id) && (saved?.previewRuntime || published || firstDraft)))
      criteria.set(task.id,DEFAULT_PRACTICE_CRITERION);
  }
  function apply(part:unknown) {
    const draft=part as {assignments?:{id:string}[]};
    if(!draft.assignments)return part;
    return {...draft,assignments:draft.assignments.map(task=>criteria.has(task.id)
      ? {...task,completionCriterion:criteria.get(task.id)} : task)};
  }
  return {...payload,state:apply(payload.state),previewRuntime:apply(payload.previewRuntime)};
}

const schema=z.object({
  assignments:z.array(z.object({
    id,title:z.string().optional().catch(undefined),mode:z.enum(["workflow","instruction"]),workflowTemplateId:id.nullish(),
    pointPlacement:z.strictObject({nodeId:id,required:z.boolean()}).optional(),
    completionCriterion:criterion.optional(),
    classPractice:settingsSchema.optional(),outputContract:outputContractSchema.optional(),
  })).default([]),
  assignmentDependencies:z.array(z.object({sourceAssignmentId:id,targetAssignmentId:id,strength:z.enum(["hard","soft"])})).default([]),
  assignmentCoverages:z.array(z.object({assignmentId:id,nodeId:id,required:z.boolean()})).default([]),
  curriculumCoverages:z.array(z.object({nodeId:id})),
  relations:releaseRelations.default([]),
});

// Build a learner-safe projection from the saved draft, never from publish request fields.
export function platformTasks(runtime:unknown, scope?:{
  map:ClassCourseMap; issues:string[];
},requiredPaths:ReadonlySet<string>=new Set()) {
  const parsed=schema.safeParse(runtime);
  const invalid=()=>new ApiError(422,"invalid_task_settings","请核对任务位置、工作流模板、案例、完成条件、前置任务和输出引用。");
  if(!parsed.success)throw invalid();
  const {assignments,assignmentCoverages,curriculumCoverages}=parsed.data;
  const points=new Set(curriculumCoverages.map(row=>row.nodeId));
  for (const task of assignments) {
    const links=assignmentCoverages.filter(c=>c.assignmentId===task.id);
    // Never publish a stale pre-normalization draft or import using
    // inconsistent implicit criteria. A save freezes the missing setting.
    if(task.pointPlacement && !task.completionCriterion)
      throw new ApiError(422,"draft_practice_criterion","请先核对实践完成标准并重新保存，再发布或导入。");
    if(task.pointPlacement && (links.length || !points.has(task.pointPlacement.nodeId)))throw invalid();
    if(task.mode==="instruction" && task.classPractice)throw invalid();
    if(task.mode==="workflow" && !task.workflowTemplateId)
      throw new ApiError(422,"public_template_required","公开工作流实践需要选择起步模板。");
    if(task.mode==="workflow" && (task.classPractice || task.outputContract &&
      (task.outputContract.outputs.length || task.outputContract.references.length))){
      const cases=task.classPractice?.cases;
      if(!cases?.length || new Set(cases.map(c=>c.id)).size!==cases.length)throw invalid();
    }
    if (links.some(link=>!points.has(link.nodeId))) throw invalid();
  }
  const ids=new Set(assignments.map(task=>task.id));
  const dependencies=parsed.data.assignmentDependencies;
  if (assignmentCoverages.some(link=>!ids.has(link.assignmentId)) ||
      dependencies.some(edge=>!ids.has(edge.sourceAssignmentId)||!ids.has(edge.targetAssignmentId))) throw invalid();
  const tasks=assignments.map(task=>({...task,...task.classPractice,
    prerequisites:dependencies.filter(edge=>edge.strength==="hard" && edge.targetAssignmentId===task.id)
      .map(edge=>edge.sourceAssignmentId),
  }));
  const positions=[...points].map(id=>({
    id,requiredPath:requiredPaths.has(id),
    tasks:assignments.flatMap(task=>{
      const coverage=assignmentCoverages.filter(link=>link.assignmentId===task.id && link.nodeId===id);
      if (!coverage.length && task.pointPlacement?.nodeId!==id) return [];
      return [{id:task.id, required:task.pointPlacement?.required ?? coverage.some(link=>link.required),
        practiceOnly:!!task.pointPlacement, completionCriterion:task.completionCriterion}];
    }),
  }));
  const relations=scope?.map.relations ?? parsed.data.relations.map(edge=>({...edge,id:edge.id??""}));
  const issues=scope?.issues ?? positionIssues(positions,relations,tasks);
  if (issues.length) throw new ApiError(422,"invalid_task_settings",releaseIssueMessage(issues,assignments) ?? invalid().message,{issues});
  const rows=assignments.map(({id,completionCriterion,outputContract,pointPlacement,classPractice})=>{
    const settings=classPractice && withoutScores(classPractice);
    return {id,completionCriterion,outputContract,pointPlacement,
      practice:settings && {...settings,cases:settings.cases.map(({id,name,description,input})=>({id,name,description,input}))}};
  });
  try {for(const item of rows)assertSubmissionSafe(item);} catch {throw invalid();}
  return rows;
}
