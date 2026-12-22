import type { CourseAuthoringDraftState } from "../authoring/courseAuthoringDraft";

export type PointReference = {
  revisionId: string;
  title: string;
  description: string;
  supplement: string;
};

export function referenceBody(ref:PointReference) {
  return [ref.description,ref.supplement].filter(Boolean).join("\n\n");
}

/** Only class draft positions may be replaced. Links owned by the course follow
 * the new point. An unverified Micro path must never be rebound by text match. */
export function copyReferencedPoint(state: CourseAuthoringDraftState, source:string, id:string, body:string): CourseAuthoringDraftState {
  const ref = state.pointReferences?.[source];
  const positions = state.addedKnowledgeNodeIds.filter(item => item.nodeId === source);
  if (!ref || positions.length !== 1 || !id.startsWith("draft-") || id === source ||
      state.addedKnowledgeCandidates.some(n=>n.id===id) || state.addedKnowledgeNodeIds.some(n=>n.nodeId===id))
    throw new Error("学习点位置已变化，请重新打开课程。");
  if (state.microPaths?.some(path=>path.knowledgeId===source))
    throw new Error("请先核对本课微学习的步骤和版本，再创建副本。");
  const replace = (value:string) => value===source ? id : value;
  const rekey = <T,>(record: Record<string,T>) =>
    Object.fromEntries(Object.entries(record).map(([key,value])=>[replace(key),value]));
  const refs = {...state.pointReferences};
  delete refs[source];
  const remap = <T extends {nodeId:string}>(item:T) => ({...item,nodeId:replace(item.nodeId)});
  return {
    ...state,
    pointReferences: refs,
    addedKnowledgeNodeIds:state.addedKnowledgeNodeIds.filter(n=>n.nodeId!==source),
    addedKnowledgeCandidates:[...state.addedKnowledgeCandidates,{
      id,chapterId:state.knowledgeChapterOverrides[source] ?? positions[0].chapterId,
      title:ref.title,description:body,copiedFrom:{nodeId:source,revisionId:ref.revisionId},
    }],
    knowledgeOrder:state.knowledgeOrder?.map(replace),
    knowledgeChapterOverrides:rekey(state.knowledgeChapterOverrides),
    manualNodePositions:rekey(state.manualNodePositions),
    learningNotes:{...rekey(state.learningNotes??{}),[id]:body},
    addedLinks:state.addedLinks.map(remap),
    removedLinks:state.removedLinks.map(remap),
    addedDependencies:state.addedDependencies.map(e=>({...e,source:replace(e.source),target:replace(e.target)})),
    assignmentCoverages:state.assignmentCoverages?.map(remap),
  };
}
