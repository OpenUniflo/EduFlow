import {hasUnmetHardPrerequisite,satisfiesTeachingPrerequisite} from "./teachingPrerequisites.js";

export type PracticePlacement={nodeId:string;required:boolean};

/** A placement locates the task. It never counts as knowledge assessment coverage. */
export function practicePlacement(value:unknown):PracticePlacement|undefined {
  if(!value || typeof value!=="object" || !("nodeId" in value) || !("required" in value))return;
  if(typeof value.nodeId!=="string" || !value.nodeId.trim() || typeof value.required!=="boolean")return;
  return {nodeId:value.nodeId,required:value.required};
}

export function accessiblePracticePoints(
  nodes:readonly string[],statuses:ReadonlyMap<string,string>,
  prerequisites:readonly {source:string;target:string;strength:string}[],
) {
  const acquired=new Set([...statuses].filter(([,s])=>satisfiesTeachingPrerequisite(s)).map(([id])=>id));
  return new Set(nodes.filter(id=>!hasUnmetHardPrerequisite(id,acquired,prerequisites)));
}
