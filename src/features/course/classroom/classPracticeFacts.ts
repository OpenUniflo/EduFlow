import type {IssueScope} from "../../../shared/learning/deliveryVersion.js";
import {practiceReceiptFacts,resolveCompletionCriterion,type CompletionRule} from "../../../shared/learning/assignmentCompletion.js";
import type {ClassCourseMap,CourseMapNode} from "./courseMap.js";
import type {PracticeReceipt} from "./model.js";

type Placement=CourseMapNode["tasks"][number];
type Positions=Map<CourseMapNode,Placement[]>;

/** One node in a chapter is one placement. The same point can occur at
 * several placements with distinct requirements, counted once together. */
export function practicePositions(map:ClassCourseMap){
  const indexed=new Map<string,Positions>();
  if(!Array.isArray(map.chapters))return indexed;
  for(const chapter of map.chapters){
    if(!Array.isArray(chapter?.nodes))continue;
    for(const node of chapter.nodes){
      if(!node?.id || !Array.isArray(node.tasks))continue;
      for(const task of node.tasks){
        if(!task?.id)continue;
        const positions=indexed.get(task.id)??new Map<CourseMapNode,Placement[]>();
        const items=positions.get(node)??[];
        items.push(task);
        positions.set(node,items);
        indexed.set(task.id,positions);
      }
    }
  }
  return indexed;
}

export function positionRule(positions:Positions|undefined,term?:unknown,pointId?:string):CompletionRule{
  if(!positions?.size)return {source:"unknown"};
  const here=[...positions].filter(([node])=>!pointId || node.id===pointId).map(([,items])=>items);
  const required=here.filter(items=>items.some(item=>item.required));
  if(!here.length)return {source:"unknown"};
  const rules=(pointId && required.length?required:here).map(items=>
    resolveCompletionCriterion([term,...items.map(item=>item.completionCriterion)]));
  if(rules.some(rule=>rule.source==="conflict"))return {source:"conflict"};
  if(term!=null)return rules[0];
  if(!rules.every(rule=>rule.criterion))return {source:"unknown"};
  return {source:"edition",criterion:rules.some(rule=>rule.criterion==="accepted")?"accepted":"submitted"};
}

export type ClassPracticeDelivery={
  revision:number;completion?:CompletionRule;
  latest?:Pick<PracticeReceipt,"status"|"created_at"|"withdrawn_at"|"reviewed_at">|null;
};

/** A retained delivery carries its own rule. Never apply a later unissued
 * requirement. A release-wide term must agree with the local placement. */
export function classPracticeRule(row:ClassPracticeDelivery|undefined,revision:number,local:CompletionRule):CompletionRule{
  const issued=row?.completion;
  if(row && row.revision!==revision)return issued??{source:"unknown" as const};
  if(issued && !issued.criterion)return issued;
  if(!issued || local.source==="conflict")return local;
  if(!local.criterion)return issued;
  return issued.source==="edition"?local:resolveCompletionCriterion([issued.criterion,local.criterion]);
}

function timestamp(value:string | null | undefined) {
  const ms=value && Date.parse(value);
  return typeof ms==="number" && Number.isSafeInteger(ms) && ms>=0 ? ms : undefined;
}

// Class approval needs its dated review. A platform result has a separate
// matched decision, so an absent display time does not erase that result.
export type ReceiptSource="class"|"platform";
export function classPracticeFacts(row:ClassPracticeDelivery|undefined,revision:number,placement:CompletionRule={source:"unknown"},
  source:ReceiptSource="class"){
  const receipt=row?.latest;
  return practiceReceiptFacts({
    status:receipt?.status,withdrawn:!!receipt?.withdrawn_at,
    submittedAt:timestamp(receipt?.created_at),acceptedAt:timestamp(receipt?.reviewed_at),
  },classPracticeRule(row,revision,placement),source==="class");
}

/** Another round is neither proof of this prerequisite nor an instruction
 * to redo a task. Missing evidence must be resolved by a teacher. */
type IssuedDependency=IssueScope & {taskId:string;revision:number};
export function issuedDependencyStatus(source:ClassPracticeDelivery|undefined,taskId:string,
  target:IssuedDependency|undefined,rows:readonly IssuedDependency[],revision:number,channel:ReceiptSource="class"){
  if(!source && target && rows.some(row=>row.taskId===taskId && row.revision===target.revision &&
    row.courseId===target.courseId && row.classId===target.classId))return "unverified_issue";
  return classDependencyStatus(source,revision,channel);
}

/** A historical submission is still readable but never unlocks a newer task. */
export function classDependencyStatus(row:ClassPracticeDelivery|undefined,revision:number,source:ReceiptSource="class"){
  return row?.revision===revision && classPracticeFacts(row,revision,undefined,source).accepted ? "accepted" : "not_started";
}
