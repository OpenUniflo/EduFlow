import {teachingGaps} from "../../../shared/learning/teachingPrerequisites.js";
import {assignmentEligibility,practiceGaps,type PracticeGap} from "../../../shared/learning/assignmentEligibility.js";
import type { KnowledgeGraph } from "../../knowledge/types.js";
import type { ClassCourseMap } from "./courseMap.js";
import type { CourseAccess } from "./courseRelease.js";

type Scope = ReadonlyMap<string, {scope?:string}>;
export type TeachingProjection={platform?:boolean;unknownMicro?:readonly string[];
  finishedReadings?:Readonly<Record<string,boolean>>;finishedPaths?:ReadonlySet<string>};

export function activePointScope(graph:Pick<KnowledgeGraph,"nodes">) {
  return new Map(graph.nodes.filter(n=>n.status==="active").map(n=>[n.id,n]));
}

// An explicitly issued practical task may itself be the first activity for a
// class-authored node. This only permits starting the review flow. It never
// declares the covered knowledge learned or bypasses a required Learn path.
export function reviewOnlyTargets(ids: string[], graph: KnowledgeGraph, acquired: Set<string>, required: Set<string>) {
  return ids.length > 0 && ids.every(id => {
    if (acquired.has(id)) return true;
    const node = graph.nodes.find(n => n.id === id);
    return node?.scope === "user" && node.status === "active" && !required.has(id) &&
      !graph.edges.some(edge => edge.target === id && edge.strength === "hard" && !acquired.has(edge.source));
  });
}

/** Class-authored positions can start with practice unless they require a
 * Learn path. Shared assessment coverage needs an instructional basis. */
export function hasPracticeBasis(authored:boolean,hasLearning:boolean,required:boolean) {
  return hasLearning || authored && !required;
}

function pointsReady(ids:readonly string[],active:Scope,map:ClassCourseMap,
  acquired:ReadonlySet<string>,required:ReadonlySet<string>,blocked:ReadonlySet<string>) {
  return ids.length>0 && ids.every(id=>{
    const target=active.get(id);
    if(!target || !hasPracticeBasis(target.scope==="user",acquired.has(id),required.has(id)))return false;
    return !blocked.has(id) && !(map.relations??[]).some(edge=>
      edge.target===id && edge.strength!=="soft" && !active.has(edge.source));
  });
}

export function issuedPointReady(ids:readonly string[],graph:KnowledgeGraph,map:ClassCourseMap,
  acquired:ReadonlySet<string>,completed:ReadonlySet<string>,requiredPaths:ReadonlySet<string>,blocks?:ReadonlySet<string>) {
  const active=activePointScope(graph);
  const blocked=blocks ?? teachingGaps(map.relations??[],{completed,mastered:new Set(),accepted:new Map()}).blocked;
  return pointsReady(ids,active,map,acquired,requiredPaths,blocked);
}

/** On the server, scope is restricted by the current graph. In projections
 * the caller supplies an already authorized edition. No graph is synthesized. */
export function issuedPracticeRules(map:ClassCourseMap,grant:CourseAccess,acquired:ReadonlySet<string>,scope?:Scope,preview?:TeachingProjection) {
  const nodes=map.chapters.flatMap(ch=>ch.nodes);
  const active=scope??new Map(nodes.map(n=>[n.id,{scope:n.revisionId?"global":"user"}]));
  const titles=new Map(nodes.filter(n=>active.has(n.id)).map(n=>[n.id,n.title]));
  const required=new Set((grant.micro??[]).filter(p=>p.required).map(p=>p.pointId));
  const baseline=new Set(acquired);
  const pending=new Set<string>(preview?.unknownMicro);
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
    if(path.required && path.completedAt===undefined && !preview?.finishedPaths?.has(path.id))pending.add(path.pointId);
    if(path.available || path.completedAt!==undefined)baseline.add(path.pointId);
  }
  return (ids:readonly string[],blocked:ReadonlySet<string>,practiceTaskId?:string)=>{
    const prerequisiteAt=(id:string)=>blocked.has(id) || !!grant.externalBlocks?.includes(id);
    const pendingMicro=ids.some(id=>pending.has(id));
    const prerequisite=ids.some(prerequisiteAt);
    const placed=practiceTaskId && practiceOnly.get(practiceTaskId);
    const valid=!practiceTaskId || (ids.length===1 && !!placed && placed.has(ids[0]));
    const ready=valid && !prerequisite && !pendingMicro && pointsReady(ids,active,map,
      placed ? new Set(ids) : baseline,required,blocked);
    // Public assessment coverage requires the student's knowledge facts.
    // Only an independent practice placement can stand on its own.
    const position=preview?.platform?{
      coverageValid:valid && ids.length>0 && ids.every(id=>active.has(id)),
      verifiedPracticePoint:!!placed,
      knowledgeStatuses:practiceTaskId?[]:ids.map(id=>acquired.has(id)?"learned":undefined),
    }:undefined;
    const missingPoints=valid?practiceGaps(ids,titles,{
      blocked:prerequisiteAt,pending:id=>pending.has(id),
      missing:id=>!placed && (preview?.platform ? !acquired.has(id) :
        !pointsReady([id],active,map,baseline,required,blocked)),
    }):[];
    return {ready,pendingMicro,blocked:prerequisite,position,missingPoints};
  };
}

export function issuedEligibility(gate:{ready:boolean;pendingMicro?:boolean;blocked?:boolean;
    missingPoints?:PracticeGap[];
    position?:Pick<Parameters<typeof assignmentEligibility>[0],"coverageValid"|"verifiedPracticePoint"|"knowledgeStatuses">},
  input:{published:boolean;status?:string;hardDependencyStatuses:Array<string|undefined>}) {
  return assignmentEligibility({...input,coverageValid:gate.ready,verifiedPracticePoint:gate.ready,
    blocked:gate.blocked,pendingMicro:gate.pendingMicro,knowledgeStatuses:[],missingPoints:gate.missingPoints,...gate.position});
}
