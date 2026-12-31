import { DEFAULT_PRACTICE_CRITERION, resolveCompletionCriterion, type CompletionCriterion } from "../../src/shared/learning/assignmentCompletion.js";
import type { ClassCourseMap } from "../../src/features/course/classroom/courseMap.js";
import type { PracticeTask } from "../../src/features/course/classroom/model.js";
import {z} from "zod";
import {publicTask} from "../../src/features/course/classroom/assessment.js";
import {practiceSettings,settingsSchema} from "../../src/features/course/classroom/practiceSettings.js";
import {ApiError} from "./http.js";
import {assertSubmissionSafe} from "../../src/shared/learning/submissionPrivacy.js";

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
type TermTask={id:string;completionCriterion?:unknown};
const draftTasks=z.object({assignments:z.array(z.object({
  id,completionCriterion:z.unknown().optional(),pointPlacement:z.unknown().optional(),
})).optional()});

function tasks(value:unknown){
  const result=draftTasks.safeParse(value);
  if(!result.success)throw invalidCriterion();
  return result.data.assignments??[];
}
function invalidCriterion(){
  return new ApiError(422,"draft_practice_criterion","请核对任务的完成标准后重新保存课程。");
}
export function hasUnmarkedPractice(runtime:unknown){
  return tasks(runtime).some(task=>task.completionCriterion==null);
}
function indexed(tasks:readonly TermTask[]){
  const byId=new Map<string,unknown[]>();
  for(const task of tasks){
    const values=byId.get(task.id)??[];
    values.push(task.completionCriterion);
    byId.set(task.id,values);
  }
  return new Map([...byId].map(([id,values])=>[id,resolveCompletionCriterion(values)]));
}

// Two draft representations can disagree after an import. Do not let an
// incidental title edit resolve that disagreement by choosing either one.
export function readDraftCriteria(payload:Record<string,unknown>){
  const frozen=indexed([...(payload.state?tasks(payload.state):[]),...(payload.previewRuntime?tasks(payload.previewRuntime):[])]);
  function project(part:unknown){
    const draft=part as {assignments?:TermTask[]}|undefined;
    if(!draft?.assignments)return part;
    return {...draft,assignments:draft.assignments.map(task=>{
      const rule=frozen.get(task.id);
      return rule && rule.source!=="unknown"?{...task,completionCriterion:rule.criterion}:task;
    })};
  }
  return {state:project(payload.state),previewRuntime:project(payload.previewRuntime)};
}

// Save a single decision in both draft representations before computing the
// release digest. A placement or a renamed task alone cannot establish novelty.
export function pinDraftCriteria(payload:{state:unknown;previewRuntime:unknown},previous:unknown,
  published?:ClassCourseMap,firstDraft=false,existing:readonly TermTask[]=[]){
  const saved=previous as {state?:unknown;previewRuntime?:unknown}|undefined;
  const prior=indexed([...(saved?.state?tasks(saved.state):[]),...(saved?.previewRuntime?tasks(saved.previewRuntime):[])]);
  const base=indexed([...existing,...(published?.chapters.flatMap(ch=>ch.nodes.flatMap(node=>node.tasks))??[])]);
  const state=tasks(payload.state),runtime=tasks(payload.previewRuntime);
  const authored=new Set(state.map(task=>task.id));
  const placement=new Set(runtime.filter(task=>task.pointPlacement).map(task=>task.id));
  const criteria=new Map<string,CompletionCriterion>();
  for(const [id,current] of indexed([...state,...runtime])){
    if(current.source==="conflict")throw invalidCriterion();
    const old=prior.get(id);
    const original=old && old.source!=="unknown"?old:base.get(id);
    const selected=current.criterion??original?.criterion;
    if(selected)criteria.set(id,selected);
    else if(!old && !base.has(id) && (firstDraft || saved?.previewRuntime || published)
      && (authored.has(id) || placement.has(id)))criteria.set(id,DEFAULT_PRACTICE_CRITERION);
  }
  function apply(part:unknown){
    const draft=part as {assignments?:TermTask[]};
    if(!draft.assignments)return part;
    return {...draft,assignments:draft.assignments.map(task=>criteria.has(task.id)
      ? {...task,completionCriterion:criteria.get(task.id)} : task)};
  }
  return {...payload,state:apply(payload.state),previewRuntime:apply(payload.previewRuntime)};
}

export function draftCriterionIssues(state:{assignments?:readonly TermTask[]},runtime:{assignments:readonly TermTask[]}){
  const checked=indexed([...(state.assignments??[]),...runtime.assignments]);
  return new Set(runtime.assignments.filter(task=>!task.completionCriterion ||
    !checked.get(task.id)?.criterion).map(task=>task.id));
}

export const missingCriterion="完成标准待核对。请明确选择有效提交或评价通过，保存草稿后再发布。";

const schema=z.object({
  assignments:z.array(z.object({
    id,title:z.string().optional().catch(undefined),mode:z.enum(["workflow","instruction"]),workflowTemplateId:id.nullish(),
    pointPlacement:z.strictObject({nodeId:id,required:z.boolean()}).optional(),
    completionCriterion:criterion.optional(),
    classPractice:z.unknown().optional(),outputContract:z.unknown().optional(),
  })).default([]),
  assignmentDependencies:z.array(z.object({sourceAssignmentId:id,targetAssignmentId:id,strength:z.enum(["hard","soft"])})).default([]),
  assignmentCoverages:z.array(z.object({assignmentId:id,nodeId:id,required:z.boolean()})).default([]),
  curriculumCoverages:z.array(z.object({nodeId:id})),
  relations:releaseRelations.default([]),
});

// Build a learner-safe projection from the saved draft, never from publish request fields.
export function platformTasks(runtime:unknown, scope?:{
  tasks:readonly PracticeTask[]; issues:string[];
},requiredPaths:ReadonlySet<string>=new Set()) {
  const parsed=schema.safeParse(runtime);
  const invalid=()=>new ApiError(422,"invalid_task_settings","请核对任务位置、工作流模板、案例、完成条件、前置任务和输出引用。");
  if(!parsed.success)throw invalid();
  const {assignmentCoverages,curriculumCoverages,relations:releaseEdges}=parsed.data;
  // A standard publication has already resolved the actual teaching template,
  // its field schemas and the assessment cases. Project exactly that result.
  // Never spread a PracticeTask into the learner's settings: the frozen
  // teacher package, materials and expected answers stay private.
  const prepared=scope && new Map(scope.tasks.map(task=>[task.id,task]));
  const assignments=parsed.data.assignments.map(task=>{
    if(prepared){
      const issued=prepared.get(task.id);
      if(!issued || (issued.mode??"workflow")!==task.mode ||
         issued.completionCriterion!==task.completionCriterion || issued.practicePointId!==task.pointPlacement?.nodeId)
        throw invalid();
      const settings=task.mode==="instruction" ? undefined : settingsSchema.safeParse(issued);
      if(settings && !settings.success)throw invalid();
      return {...task,outputContract:issued.outputContract,classPractice:settings?.data};
    }
    const compiled=practiceSettings(task,{publicTemplate:true,legacyImport:true});
    if(!compiled.valid)throw new ApiError(422,compiled.field==="template"?"public_template_required":"invalid_task_settings",
      "任务“"+(task.title?.trim()||task.id)+"”"+compiled.reason,{taskId:task.id,field:compiled.field});
    return {...task,outputContract:compiled.outputContract,
      classPractice:task.mode==="instruction" || task.classPractice===undefined ? undefined : compiled.settings};
  });
  const points=new Set(curriculumCoverages.map(row=>row.nodeId));
  for (const task of assignments) {
    const links=assignmentCoverages.filter(c=>c.assignmentId===task.id);
    if((task.pointPlacement || links.length) && !task.completionCriterion)
      throw new ApiError(422,"draft_practice_criterion","任务“"+(task.title?.trim()||task.id)+"”"+missingCriterion,
        {taskId:task.id,field:"completion"});
    if(task.pointPlacement && (links.length || !points.has(task.pointPlacement.nodeId)))throw invalid();
    if (links.some(link=>!points.has(link.nodeId))) throw invalid();
  }
  const ids=new Set(assignments.map(task=>task.id));
  if(ids.size!==assignments.length || (scope && scope.tasks.length!==ids.size))throw invalid();
  const dependencies=parsed.data.assignmentDependencies;
  if (assignmentCoverages.some(link=>!ids.has(link.assignmentId)) ||
      dependencies.some(edge=>!ids.has(edge.sourceAssignmentId)||!ids.has(edge.targetAssignmentId))) throw invalid();
  const issues=scope?.issues ?? importIssues();
  function importIssues(){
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
    const relations=releaseEdges.map(edge=>({...edge,id:edge.id??""}));
    return positionIssues(positions,relations,tasks);
  }
  if (issues.length) throw new ApiError(422,"invalid_task_settings",releaseIssueMessage(issues,scope?.tasks??assignments) ?? invalid().message,{issues});
  const rows=assignments.map(({id,completionCriterion,outputContract,pointPlacement,classPractice})=>({
    id,completionCriterion,outputContract,pointPlacement,
    practice:classPractice && publicTask(classPractice),
  }));
  try {for(const item of rows)assertSubmissionSafe(item);} catch {throw invalid();}
  return rows;
}
