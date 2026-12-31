import type {CompletionRule} from "../../../shared/learning/assignmentCompletion.js";
import type {PointDelivery} from "./classPointProgress.js";
import type {PracticeTask} from "./model.js";
import {previewSources} from "./simulationInputs.js";
import {simulationDate} from "./simulationTimeline.js";
import {namesakeLabels,taskChoiceLabel} from "./labels.js";

export type PreviewTask=PracticeTask & {releaseId?:string;roundNumber?:number};
type Issue={
  releaseId:string;taskId:string;title:string;roundNumber:number;
  completion:CompletionRule;canReview:boolean;
};
export type OriginalAssumptions=Record<string,Record<string,{releaseId:string;reviewed?:number}>>;

// The instructor sees declarations, never a learner's deliveries or outputs.
// Same ordinal is the output scope only. It cannot pair a prerequisite.
export function teachingIssues(releases:readonly (Issue & {task?:PracticeTask})[],
  selected:readonly (PracticeTask & {releaseId:string})[],revision:number){
  const required=new Set(selected.flatMap(task=>task.prerequisites));
  const byId=new Map(releases.map(row=>[row.releaseId,row]));
  const counts=new Map<string,number>();
  const sameRound=new Map<number,PreviewTask[]>();
  for(const {taskId,releaseId,task,roundNumber} of releases){
    counts.set(taskId,(counts.get(taskId)??0)+1);
    if(!task)continue;
    const tasks=sameRound.get(roundNumber)??[];
    tasks.push({...task,releaseId,roundNumber});
    sameRound.set(roundNumber,tasks);
  }
  const names=namesakeLabels(releases,row=>row.taskId,row=>row.title);
  const prerequisites=releases.flatMap(issue=>{
    const {task,...row}=issue;
    return required.has(row.taskId) && (!task || (counts.get(row.taskId)??0)>1)
      ? [{...row,title:taskChoiceLabel(row.title,names.get(issue),task??{})}] : [];
  });
  const inputs=Object.fromEntries(selected.map(task=>{
    const ordinal=byId.get(task.releaseId)?.roundNumber;
    const candidates=ordinal?sameRound.get(ordinal)??[]:[];
    return [task.releaseId,Object.fromEntries((task.outputContract?.references??[]).map(link=>
      [link.input,previewSources(task,link,candidates,revision)]))];
  }));
  return {prerequisites,inputs};
}
export type TeachingIssues=ReturnType<typeof teachingIssues>;

// Only the prerequisite lookup sees these hypothetical pairings. Feeding
// them into the edition rows would also give the latest round credit.
export function originalEvidence(rows:readonly PointDelivery[],tasks:readonly PreviewTask[],
  issues:readonly Issue[]|undefined,choices:OriginalAssumptions|undefined){
  if(!issues?.length)return rows;
  const ambiguous=new Set(issues.map(row=>row.taskId));
  const all:PointDelivery[]=[];
  for(const target of rows){
    const task=tasks.find(t=>t.releaseId===target.releaseId && t.id===target.taskId);
    if(!target.releaseId || !task?.prerequisites.length){
      all.push(target);
      continue;
    }
    const peers=new Map<string,[string,string]>();
    for(const row of rows)if(row.releaseId && (row===target || task.prerequisites.includes(row.taskId) && !ambiguous.has(row.taskId)))
      peers.set(row.taskId,[row.id,row.releaseId]);
    for(const id of task.prerequisites){
      if(!ambiguous.has(id))continue;
      const choice=choices?.[target.releaseId]?.[id];
      const original=issues.find(issue=>issue.taskId===id && issue.releaseId===choice?.releaseId);
      const time=simulationDate(choice?.reviewed);
      // Keep the existence of another release visible to the shared resolver
      // even if every candidate was incomplete and omitted from the map.
      const key=JSON.stringify([target.releaseId,id,original?.releaseId]);
      const valid=original?.canReview && original.completion.criterion;
      if(valid)peers.set(id,[key,original.releaseId]);
      all.push({id:key,taskId:id,releaseId:original?.releaseId,classId:target.classId,
        courseId:target.courseId,revision:target.revision,publishedAt:target.publishedAt,completion:original?.completion,
        latest:valid && time ? {status:"accepted",created_at:time,reviewed_at:time}:null});
    }
    all.push({...target,issuePeers:Object.fromEntries(peers)});
  }
  return all;
}
