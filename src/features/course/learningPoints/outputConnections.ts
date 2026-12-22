import type {ClassCourseMap} from "../classroom/courseMap";
import {deliveriesForEdition} from "../../../shared/learning/deliveryVersion.js";

export type OutputUse={source_delivery:string;target_delivery:string;basis:"text"|"local_run"|"workflow_copy"};
export type OutputConnection={
  source:string;target:string;sourceTask:string;targetTask:string;basis:OutputUse["basis"];
};
export function outputConnections(map:ClassCourseMap,revision:number,
  issued:readonly {id:string;taskId:string;revision:number;publishedAt:string;roundNumber?:number}[],
  uses:readonly OutputUse[]) {
  const positions=new Map<string,Set<string>>();
  for(const chapter of map.chapters) for(const point of chapter.nodes) for(const task of point.tasks) {
    const ids=positions.get(task.id)??new Set<string>();
    ids.add(point.id);
    positions.set(task.id,ids);
  }
  const current=new Map([...deliveriesForEdition(issued,revision).values()]
    .filter(row=>row.revision===revision).map(row=>[row.id,row.taskId]));
  return resolveConnections(positions,uses.flatMap(row=>{
    const source_task=current.get(row.source_delivery),target_task=current.get(row.target_delivery);
    return source_task && target_task?[{source_task,target_task,basis:row.basis}]:[];
  }));
}

export type PlatformUse={source_task:string;target_task:string;basis:OutputUse["basis"]};
export function platformConnections(points:readonly {id:string;assignmentIds:readonly string[]}[],uses:readonly PlatformUse[]){
  const positions=new Map<string,Set<string>>();
  for(const point of points)for(const id of point.assignmentIds){
    const ids=positions.get(id)??new Set<string>();
    ids.add(point.id);
    positions.set(id,ids);
  }
  return resolveConnections(positions,uses);
}

function resolveConnections(positions:Map<string,Set<string>>,uses:readonly PlatformUse[]){
  const links=new Map<string,OutputConnection>();
  for(const use of uses) {
    const {source_task:sourceTask,target_task:targetTask}=use;
    if(!sourceTask || !targetTask) continue;
    const a=positions.get(sourceTask),b=positions.get(targetTask);
    // Do not guess which of several legacy placements represents the source.
    if(a?.size!==1 || b?.size!==1) continue;
    const link={source:[...a][0],target:[...b][0],sourceTask,targetTask,basis:use.basis};
    links.set(JSON.stringify(link),link);
  }
  return [...links.values()];
}

export function connectionEdges(links:readonly OutputConnection[]) {
  const edges=new Map<string,{id:string;source:string;target:string;relation:string}>();
  for(const {source,target} of links) {
    if(source===target) continue;
    const id=JSON.stringify(["output",source,target]);
    edges.set(id,{id,source,target,relation:"output"});
  }
  return [...edges.values()];
}
