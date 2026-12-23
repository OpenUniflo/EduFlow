import type {ClassCourseMap} from "../classroom/courseMap.js";
import type {RoutePrerequisite} from "../../../shared/learning/routePlanning.js";

/** A release owns only the relations between its own positions.
 * External factual prerequisites still belong to the shared graph. */
export function editionEdges(edition:ClassCourseMap) {
  const positions=new Map(edition.chapters.flatMap(ch=>ch.nodes.map(point=>[point.id,point] as const)));
  const local: Array<RoutePrerequisite & {reason:string}>=[];
  for(const edge of edition.relations??[]) if(edge.strength) local.push({...edge,strength:edge.strength,reason:edge.reason??""});
  return {positions,local,external:(edge:{source:string;target:string})=>!positions.has(edge.source)||!positions.has(edge.target)};
}
