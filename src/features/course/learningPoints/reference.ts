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

/** Editor buffers and the studio use the same overlay. Never turn a
 * supplement into replacement text for a shared learning point. */
export function editPointBodies(state:CourseAuthoringDraftState, changes:Record<string,string>) {
  const learningNotes={...state.learningNotes};
  const pointReferences={...state.pointReferences};
  for (const [id,value] of Object.entries(changes)) {
    if (Object.prototype.hasOwnProperty.call(pointReferences,id)) {
      pointReferences[id]={...pointReferences[id],supplement:value};
    } else learningNotes[id]=value;
  }
  return {...state,learningNotes,pointReferences,
    addedKnowledgeCandidates:state.addedKnowledgeCandidates.map(c=>
      Object.prototype.hasOwnProperty.call(changes,c.id) ? {...c,description:changes[c.id]} : c)};
}

// A change of revision keeps the point identity. Only a local, unpublished
// draft may move to a different point when creating an independent copy.
export function hasUnverifiedMicro(state:CourseAuthoringDraftState,node:string,copy=false) {
  return state.microPaths?.some(path=>{
    if(path.knowledgeId!==node)return false;
    if(path.scope!=="course" || path.courseId!==state.courseId || path.classEdition ||
       path.mode!=="learn" || !path.id)return true;
    if(state.microPathsEdited && path.status==="draft" && path.revision===undefined)return false;
    return copy || path.status!=="published" || !Number.isSafeInteger(path.revision) ||
      (path.revision??0)<1 || typeof path.required!=="boolean" || !Array.isArray(path.units) ||
      !path.units.some(unit=>unit?.required) || path.units.some(unit=>unit?.pathId!==path.id ||
        !unit.id || !Array.isArray(unit.steps) || !unit.steps.length || unit.steps.some(step=>!step?.id));
  });
}

/** Only class draft positions may be replaced. Links owned by the course follow
 * the new point. An unverified Micro path must never be rebound by text match. */
export function copyReferencedPoint(state: CourseAuthoringDraftState, source:string, id:string, body:string): CourseAuthoringDraftState {
  const ref = state.pointReferences?.[source];
  const positions = state.addedKnowledgeNodeIds.filter(item => item.nodeId === source);
  if (!ref || positions.length !== 1 || !id.startsWith("draft-") || id === source ||
      state.addedKnowledgeCandidates.some(n=>n.id===id) || state.addedKnowledgeNodeIds.some(n=>n.nodeId===id))
    throw new Error("学习点位置已变化，请重新打开课程。");
  if (hasUnverifiedMicro(state,source,true))
    throw new Error("请先核对本课小练习的步骤和版本，再创建副本。");
  const replace = (value:string) => value===source ? id : value;
  const rekey = <T,>(record: Record<string,T>) =>
    Object.fromEntries(Object.entries(record).map(([key,value])=>[replace(key),value]));
  const refs = {...state.pointReferences};
  delete refs[source];
  const remap = <T extends {nodeId:string}>(item:T) => ({...item,nodeId:replace(item.nodeId)});
  return {
    ...state,
    pointReferences: refs,
    // A class supplement receives a different published identity when its
    // knowledgeId changes. Never move a published path or an original.
    microPaths:state.microPaths?.map(path=>path.knowledgeId===source ? {...path,knowledgeId:id} : path),
    addedKnowledgeNodeIds:state.addedKnowledgeNodeIds.filter(n=>n.nodeId!==source),
    addedKnowledgeCandidates:[...state.addedKnowledgeCandidates,{
      id,chapterId:state.knowledgeChapterOverrides[source] ?? positions[0].chapterId,
      title:ref.title,description:body,copiedFrom:{nodeId:source,revisionId:ref.revisionId},
    }],
    requiredReadings:state.requiredReadings?.map(replace),
    readingSeconds:state.readingSeconds && rekey(state.readingSeconds),
    knowledgeOrder:state.knowledgeOrder?.map(replace),
    knowledgeChapterOverrides:rekey(state.knowledgeChapterOverrides),
    manualNodePositions:rekey(state.manualNodePositions),
    learningNotes:{...rekey(state.learningNotes??{}),[id]:body},
    addedLinks:state.addedLinks.map(remap),
    removedLinks:state.removedLinks.map(remap),
    addedDependencies:state.addedDependencies.map(e=>({...e,source:replace(e.source),target:replace(e.target)})),
    assignmentCoverages:state.assignmentCoverages?.map(remap),
    assignments:state.assignments?.map(task=>task.pointPlacement?.nodeId===source
      ? {...task,pointPlacement:remap(task.pointPlacement)} : task),
  };
}

/** Existing bindings use the same upgrade rules for published and draft positions. */
export function upgradePinnedReference(state: CourseAuthoringDraftState, id: string, current: PointReference) {
  const prior = state.pointReferences?.[id];
  if (!prior || !current.revisionId || state.learningNotes?.[id] !== undefined)
    throw new Error("学习点位置或原修订不可用，请重新打开课程。");
  if (hasUnverifiedMicro(state,id))
    throw new Error("请先核对本课小练习的步骤和版本。");
  return {...state, pointReferences: {...state.pointReferences,
    [id]: {...current, supplement: prior.supplement}}};
}

/** Explicit teacher review of a legacy position or upgrade of a pinned source.
 * Preserve additions. An edited legacy body can only leave the review as a copy. */
export function updateReferencedPoint(state:CourseAuthoringDraftState,id:string,current:PointReference,copyId?:string) {
  const prior=state.pointReferences?.[id];
  if (!current.revisionId || state.addedKnowledgeNodeIds.filter(item=>item.nodeId===id).length!==1)
    throw new Error("学习点位置或原修订不可用，请重新打开课程。");
  if(prior) return upgradePinnedReference(state,id,current);
  if(hasUnverifiedMicro(state,id))
    throw new Error("请先核对本课小练习的步骤和版本。");
  const learningNotes={...state.learningNotes};
  const previousBody=learningNotes[id];
  delete learningNotes[id];
  const next={...state,learningNotes,pointReferences:{...state.pointReferences,
    [id]:{...current,supplement:""}}};
  if(previousBody!==undefined && previousBody!==current.description) {
    if(!copyId) throw new Error("旧正文与原修订不一致，请创建独立副本。");
    return copyReferencedPoint(next,id,copyId,previousBody);
  }
  return next;
}
