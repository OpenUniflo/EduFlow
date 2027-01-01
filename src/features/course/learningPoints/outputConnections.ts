import type {ClassCourseMap} from "../classroom/courseMap";
import {coursePlacements} from "../classroom/coursePlacements.js";
import {deliveriesForEdition} from "../../../shared/learning/deliveryVersion.js";

export type OutputUse={source_delivery:string;target_delivery:string;basis:"text"|"local_run"|"workflow_copy"};
export type PlatformUse={source_task:string;target_task:string;basis:OutputUse["basis"]};
export type OutputConnection<Basis=OutputUse["basis"]>={
  source:string;target:string;sourceTask:string;targetTask:string;basis:Basis;
};
/** Metadata only. Opening a snapshot still requires the original task's authorized reader. */
export type OutputVersion={
  id:string;taskId:string;outputId:string;version:number;createdAt:string;deliveryId?:string;roundNumber?:number;
};
export type OutputReference={sourceId:string;targetId:string;input:string;basis:OutputUse["basis"]};
export type OutputSummary={versions:OutputVersion[];uses:OutputReference[]};
export type OutputDetail={
  source:OutputVersion;target:OutputVersion;input:string;basis:OutputUse["basis"];sourceViews:string[];targetViews:string[];
};
type OutputTask={title:string;versions:OutputVersion[];viewIds:string[]};
export type OutputProjection={
  tasks:Map<string,OutputTask>;versions:OutputVersion[];details:OutputDetail[];unresolved:OutputDetail[];links:OutputConnection[];
};

function savedUses(outputs?:OutputSummary) {
  const versions=new Map(outputs?.versions.map(version=>[version.id,version]));
  const uses=new Map<string,Pick<OutputDetail,"source"|"target"|"input"|"basis">>();
  for(const {sourceId,targetId,input,basis} of outputs?.uses??[]){
    const source=versions.get(sourceId),target=versions.get(targetId);
    // The immutable link key is (result version, input), not the task pair.
    if(source && target)uses.set(JSON.stringify([targetId,input]),{source,target,input,basis});
  }
  return {versions,uses:[...uses.values()]};
}

/** The legacy platform endpoint exposes distinct task pairs, without snapshot IDs. */
export function platformUses(outputs?:OutputSummary) {
  const pairs=new Map<string,PlatformUse>();
  for(const {source,target,basis} of savedUses(outputs).uses){
    const pair={source_task:source.taskId,target_task:target.taskId,basis};
    pairs.set(JSON.stringify(pair),pair);
  }
  return [...pairs.values()].sort((a,b)=>a.source_task.localeCompare(b.source_task) ||
    a.target_task.localeCompare(b.target_task) || a.basis.localeCompare(b.basis));
}

/** The same authorized task can have several visible lesson positions. Never
 * choose the first occurrence on behalf of a saved use. */
export function outputProjection(map:ClassCourseMap,outputs?:OutputSummary):OutputProjection {
  const tasks=new Map<string,OutputTask>();
  for(const {node,viewId} of coursePlacements(map))for(const {id,title} of node.tasks){
    const task:OutputTask=tasks.get(id)??{title,versions:[],viewIds:[]};
    if(!task.viewIds.includes(viewId))task.viewIds.push(viewId);
    tasks.set(id,task);
  }
  const saved=savedUses(outputs);
  // Self-supplied inputs can explain a use but are not produced outputs.
  const versions=[...saved.versions.values()].filter(v=>!v.outputId.startsWith("@input/"));
  for(const version of versions)tasks.get(version.taskId)?.versions.push(version);
  const details=saved.uses.map(use=>({...use,sourceViews:tasks.get(use.source.taskId)?.viewIds??[],
    targetViews:tasks.get(use.target.taskId)?.viewIds??[]}));
  const unresolved=details.filter(row=>row.sourceViews.length!==1 || row.targetViews.length!==1);
  const links=resolveConnections(id=>tasks.get(id)?.viewIds,details.map(({source,target,basis})=>({
    source_task:source.taskId,target_task:target.taskId,basis,
  })));
  return {tasks,versions,details,unresolved,links};
}

type IssuedOutput={id:string;taskId:string;revision:number;publishedAt:string;roundNumber?:number};
export function outputDeliveries(issued:readonly IssuedOutput[],revision:number,grantedRevision=0) {
  return [...deliveriesForEdition(issued,revision,grantedRevision).values()].filter(row=>row.revision===revision);
}

export function outputConnections(map:ClassCourseMap,revision:number,issued:readonly IssuedOutput[],uses:readonly OutputUse[]) {
  const current=new Map(outputDeliveries(issued,revision).map(row=>[row.id,row.taskId]));
  const {tasks}=outputProjection(map);
  return resolveConnections(id=>tasks.get(id)?.viewIds,uses.flatMap(row=>{
    const source_task=current.get(row.source_delivery),target_task=current.get(row.target_delivery);
    return source_task && target_task?[{source_task,target_task,basis:row.basis}]:[];
  }));
}

export function platformConnections(points:readonly {id:string;assignmentIds:readonly string[]}[],uses:readonly PlatformUse[]){
  const positions=new Map<string,Set<string>>();
  for(const point of points)for(const id of point.assignmentIds){
    const ids=positions.get(id)??new Set<string>();
    ids.add(point.id);
    positions.set(id,ids);
  }
  return resolveConnections(id=>[...positions.get(id)??[]],uses);
}

export function resolveConnections<Basis extends OutputUse["basis"]|"planned">(
  positions:(task:string)=>string[]|undefined,
  uses:readonly {source_task:string;target_task:string;basis:Basis}[],
){
  const links=new Map<string,OutputConnection<Basis>>();
  for(const use of uses) {
    const {source_task:sourceTask,target_task:targetTask}=use;
    if(!sourceTask || !targetTask) continue;
    const a=positions(sourceTask),b=positions(targetTask);
    // Do not guess which of several legacy placements represents the source.
    if(a?.length!==1 || b?.length!==1) continue;
    const link={source:a[0],target:b[0],sourceTask,targetTask,basis:use.basis};
    links.set(JSON.stringify(link),link);
  }
  return [...links.values()];
}

export type CourseConnection=OutputConnection | OutputConnection<"planned">;

export function connectionEdges(links:readonly CourseConnection[]) {
  const edges=new Map<string,{id:string;source:string;target:string;relation:string}>();
  for(const {source,target} of links) {
    if(source===target) continue;
    const id=JSON.stringify(["output",source,target]);
    edges.set(id,{id,source,target,relation:"output"});
  }
  return [...edges.values()];
}
