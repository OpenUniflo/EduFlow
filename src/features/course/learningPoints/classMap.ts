import type { KnowledgeGraph, KnowledgeNode } from "../../knowledge/types";

export type ClassMapPoint = {
  id:string;
  revisionId:string;
  type:KnowledgeNode["type"];
  title:string;
  description:string;
  courseId:string;
  classId:string|null;
  revision:number;
  authored:boolean;
  draft?:boolean;
  detached?:boolean;
};

/** Project only the revisions supplied by the authorized server response. Keep
 * one node per identity and retain all granted contexts for course selection. */
export function withClassPoints(graph:KnowledgeGraph,points:readonly ClassMapPoint[]):KnowledgeGraph {
  if(!points.length) return graph;
  const nodes=new Map(graph.nodes.map(node=>[node.id,node]));
  const selected=new Map<string,ClassMapPoint>();
  for(const point of points){
    const current=selected.get(point.id);
    // Edition counters are sortable only inside one course. Use a stable
    // representative for discovery, never as implicit course authorization.
    if(!current || (current.authored!==point.authored ? point.authored :
        !!current.draft!==!!point.draft ? point.draft :
        current.courseId!==point.courseId ? point.courseId<current.courseId :
        current.revision!==point.revision ? current.revision<point.revision :
        point.revisionId<current.revisionId)) selected.set(point.id,point);
  }
  for(const point of selected.values()){
    const existing=nodes.get(point.id);
    if(existing && (!point.authored || existing.scope!=="user" || existing.status!=="active")) continue;
    nodes.set(point.id,{
      masteryCriteria:[],provenance:[],...existing,
      id:point.id,currentRevisionId:point.revisionId,title:point.title,description:point.description,
      type:point.type,scope:"user",status:"active",
    });
  }
  return {...graph,nodes:[...nodes.values()]};
}
