import {teachingGaps} from "../../../shared/learning/teachingPrerequisites.js";
import {assignmentEligibility} from "../../../shared/learning/assignmentEligibility.js";
import type { KnowledgeGraph } from "../../knowledge/types.js";
import type { ClassCourseMap } from "./courseMap.js";
import type { CourseAccess } from "./courseRelease.js";

type Scope = ReadonlyMap<string, {scope?:string}>;

function pointsReady(ids:readonly string[],active:Scope,map:ClassCourseMap,
  acquired:ReadonlySet<string>,required:ReadonlySet<string>,blocked:ReadonlySet<string>) {
  return ids.length>0 && ids.every(id=>{
    const target=active.get(id);
    if(!target || (!acquired.has(id) && (target.scope!=="user" || required.has(id))))return false;
    return !blocked.has(id) && !(map.relations??[]).some(edge=>
      edge.target===id && edge.strength!=="soft" && !active.has(edge.source));
  });
}

export function issuedPointReady(ids:readonly string[],graph:KnowledgeGraph,map:ClassCourseMap,
  acquired:ReadonlySet<string>,completed:ReadonlySet<string>,requiredPaths:ReadonlySet<string>,blocks?:ReadonlySet<string>) {
  const active=new Map(graph.nodes.filter(n=>n.status==="active").map(n=>[n.id,n]));
  const blocked=blocks ?? teachingGaps(map.relations??[],{completed,mastered:new Set(),accepted:new Map()}).blocked;
  return pointsReady(ids,active,map,acquired,requiredPaths,blocked);
}

/** On the server, scope is restricted by the current graph. In projections
 * the caller supplies an already authorized edition. No graph is synthesized. */
export function issuedPracticeRules(map:ClassCourseMap,grant:CourseAccess,acquired:ReadonlySet<string>,scope?:Scope) {
  const nodes=map.chapters.flatMap(ch=>ch.nodes);
  const active=scope??new Map(nodes.map(n=>[n.id,{scope:n.revisionId?"global":"user"}]));
  const required=new Set((grant.micro??[]).filter(p=>p.required).map(p=>p.pointId));
  const baseline=new Set(acquired);
  const pending=new Set<string>();
  const practiceOnly=new Map<string,Set<string>>();
  for(const node of nodes){
    if(node.requiredBaseMicro && !grant.micro?.some(p=>p.pointId===node.id && !p.sourceCourseId && p.required))
      pending.add(node.id);
    for(const task of node.tasks)if(task.practiceOnly){
      const points=practiceOnly.get(task.id)??new Set<string>();
      points.add(node.id);
      practiceOnly.set(task.id,points);
    }
  }
  for(const path of grant.micro??[]){
    if(path.required && path.completedAt===undefined)pending.add(path.pointId);
    if(path.available || path.completedAt!==undefined)baseline.add(path.pointId);
  }
  return (ids:readonly string[],blocked:ReadonlySet<string>,practiceTaskId?:string)=>{
    const pendingMicro=ids.some(id=>pending.has(id));
    const prerequisite=ids.some(id=>blocked.has(id) || grant.externalBlocks?.includes(id));
    const placed=practiceTaskId && practiceOnly.get(practiceTaskId);
    const valid=!practiceTaskId || (ids.length===1 && !!placed && placed.has(ids[0]));
    const ready=valid && !prerequisite && !pendingMicro && pointsReady(ids,active,map,
      placed ? new Set(ids) : baseline,required,blocked);
    return {ready,pendingMicro,blocked:prerequisite};
  };
}

export function issuedEligibility(gate:{ready:boolean;pendingMicro?:boolean;blocked?:boolean},
  input:{published:boolean;status?:string;hardDependencyStatuses:Array<string|undefined>}) {
  return assignmentEligibility({...input,coverageValid:gate.ready,verifiedPracticePoint:gate.ready,
    blocked:gate.blocked,pendingMicro:gate.pendingMicro,knowledgeStatuses:[]});
}
