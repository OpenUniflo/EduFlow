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
};

/** Project only the revisions supplied by the authorized server response. Keep
 * one node per identity and retain all granted contexts for course selection. */
export function withClassPoints(graph:KnowledgeGraph,points:readonly ClassMapPoint[]):KnowledgeGraph {
  if(!points.length) return graph;
  const nodes=new Map(graph.nodes.map(node=>[node.id,node]));
  const selected=new Map<string,ClassMapPoint>();
  for(const point of points){
    const current=selected.get(point.id);
    if(!current || current.revision<point.revision) selected.set(point.id,point);
  }
  for(const point of selected.values()){
    if(nodes.has(point.id)) continue;
    nodes.set(point.id,{
      id:point.id,currentRevisionId:point.revisionId,title:point.title,description:point.description,
      type:point.type,scope:"user",status:"active",masteryCriteria:[],provenance:[],
    });
  }
  return {...graph,nodes:[...nodes.values()]};
}
