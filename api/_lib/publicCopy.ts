import {createHash} from "node:crypto";
import type {SavedCourseDraft} from "./classPractice.js";
import {ApiError} from "./http.js";

/** Publish a fresh identity, never widen the ACL of the teacher's private
 * revision chain. Only rewrite typed references, never free text or answers. */
export function publicCopyProjection(draft:SavedCourseDraft,revision:number) {
  const authored=(id:string)=>draft.platformPointVersion===1 && id.startsWith("draft-knowledge-");
  const copies=draft.state.addedKnowledgeCandidates.filter(c=>c.copiedFrom || c.replacedCoverageIds?.length || authored(c.id));
  if(!copies.length)return;
  const aliases=new Map(copies.map(c=>[c.id,"public-copy-"+createHash("sha256")
    .update(JSON.stringify([draft.state.courseId,revision,c.id])).digest("hex")]));
  if(aliases.size!==copies.length || copies.some(c=>c.copiedFrom ? (!authored(c.id) && !c.replacedCoverageIds?.length) : !!c.replacedCoverageIds || !authored(c.id)))
    throw new ApiError(409,"copy_origin_required","无法核对副本的来源和原修订，请重新创建副本。");
  const id=(key:string)=>aliases.get(key)??key;
  const record=<T>(input?:Record<string,T>)=>Object.fromEntries(Object.entries(input??{}).map(([key,v])=>[id(key),v]));
  const payload=structuredClone(draft);
  const {state,previewRuntime:rt}=payload;
  state.addedKnowledgeCandidates=state.addedKnowledgeCandidates.map(c=>{
    if(!aliases.has(c.id))return c;
    const next={...c,id:id(c.id),description:state.learningNotes?.[c.id]??c.description};
    delete next.replacedCoverageIds;
    return next;
  });
  for(const link of state.practiceLinks??[])link.pointId=id(link.pointId);
  for(const point of state.addedKnowledgeNodeIds)point.nodeId=id(point.nodeId);
  for(const edge of state.addedDependencies){
    edge.source=id(edge.source);
    edge.target=id(edge.target);
  }
  state.learningNotes=record(state.learningNotes);
  state.readingSeconds=record(state.readingSeconds);
  state.requiredReadings=state.requiredReadings?.map(id);
  state.knowledgeOrder=state.knowledgeOrder?.map(id);
  for(const path of state.microPaths??[])path.knowledgeId=id(path.knowledgeId);
  for(const link of [...rt.curriculumCoverages,...rt.assignmentCoverages,...rt.materialKnowledgeCoverages,...rt.targetKnowledge??[]])
    link.nodeId=id(link.nodeId);
  for(const task of rt.assignments)if(task.pointPlacement)task.pointPlacement.nodeId=id(task.pointPlacement.nodeId);
  return {payload,aliases:Object.fromEntries(aliases)};
}
