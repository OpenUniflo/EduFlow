import {affectedTasks} from "./assignmentEdit";
import {removeCourseKnowledge,removeMaterialLink,withoutChapterHeader,type CourseAuthoringDraftState} from "./courseAuthoringDraft";
import {selectPrimaryCurriculumCoverage} from "../curriculum/curriculumOrdering";
import type {CourseRuntimeData} from "../runtime/courseRuntime";
import type {ClassCourseMap} from "../classroom/courseMap";

type Edges=readonly {source:string;target:string}[];

/** Remove a course placement only. Preserve the underlying library, assignment
 * definitions, publications and history. Disconnected tasks remain drafts. */
export function planPointRemoval(state:CourseAuthoringDraftState,runtime:CourseRuntimeData,map:ClassCourseMap,id:string) {
  const point=map.chapters.flatMap(c=>c.nodes).find(n=>n.id===id);
  if(!point || (!state.addedKnowledgeCandidates.some(n=>n.id===id) && !state.addedKnowledgeNodeIds.some(n=>n.nodeId===id)))
    throw Error("学习点已变更，请刷新后重试。");
  return planCoursePointRemoval(state,runtime,id,point.title,map.relations??[]);
}

/** Only the last placement detaches a point's requirements, tasks and materials. */
function removePoints(state:CourseAuthoringDraftState,runtime:CourseRuntimeData,ids:Set<string>,edges:Edges) {
  const path=state.microPaths?.find(path=>ids.has(path.knowledgeId));
  if(path)throw Error("请先处理关联的课程小练习"+(path.title?"「"+path.title+"」":"")+"，再移除学习点。");
  const relations=edges.filter(edge=>ids.has(edge.target) || ids.has(edge.source));
  const links=runtime.materialKnowledgeCoverages.filter(row=>ids.has(row.nodeId));
  const materials=new Set(links.map(row=>row.materialId));
  const coverages=runtime.assignmentCoverages.filter(c=>!ids.has(c.nodeId));
  const affected=new Set(runtime.assignmentCoverages.filter(row=>ids.has(row.nodeId)).map(c=>c.assignmentId));
  const tasks=runtime.assignments.filter(task=>affected.has(task.id) || (task.pointPlacement && ids.has(task.pointPlacement.nodeId)));
  const retained=new Set(coverages.map(row=>row.assignmentId));
  const detached=new Set(tasks.filter(task=>!retained.has(task.id) &&
    (!task.pointPlacement || ids.has(task.pointPlacement.nodeId))).map(task=>task.id));
  const consumers=affectedTasks(runtime.assignments,runtime.assignmentDependencies,detached);
  let next=state;
  for(const id of ids)next=removeCourseKnowledge(next,id);
  // Clearing removedKnowledgeNodeIds when a point is added again must not
  // resurrect its old material bindings from the editing base.
  for(const {nodeId,materialId} of links)next=removeMaterialLink(next,{nodeId,materialId});
  function omit<T>(record:Record<string,T>|undefined) {
    if(!record) return;
    const result={...record};
    for(const id of ids)delete result[id];
    return result;
  }
  const draft:CourseAuthoringDraftState=!ids.size ? state : {
    ...next,pointReferences:omit(state.pointReferences),learningNotes:omit(state.learningNotes),
    manualNodePositions:omit(state.manualNodePositions)??{},
    knowledgeOrder:state.knowledgeOrder?.filter(n=>!ids.has(n)),
    readingSeconds:omit(state.readingSeconds),
    requiredReadings:state.requiredReadings?.filter(n=>!ids.has(n)),
    addedLinks:state.addedLinks.filter(link=>!ids.has(link.nodeId)),
    practiceLinks:state.practiceLinks?.filter(link=>!ids.has(link.pointId) && !detached.has(link.taskId)),
    assignmentCoverages:coverages,
    assignments:runtime.assignments.map(task=>task.pointPlacement && ids.has(task.pointPlacement.nodeId)
      ? {...task,pointPlacement:undefined} : task),
  };
  const details=[
    "解除材料关联 "+materials.size+" 项、学习前置关系 "+relations.length+" 条。",
    ...tasks.map(task=>task.title+" · "+(detached.has(task.id)?"将转为未安排的草稿":"保留其他学习点的位置")),
    ...consumers.map(task=>"请在发布前核对「"+task.title+"」的前置任务或输出引用。"),
    "保留已发布版本、原学习点、材料库和历史提交。",
  ];
  return {draft,details,consumers};
}

export function planCoursePointRemoval(state:CourseAuthoringDraftState,runtime:CourseRuntimeData,
  id:string,title:string,edges:Edges) {
  const positions=runtime.curriculumCoverages.filter(row=>row.nodeId===id);
  const lessons=new Set(positions.map(row=>row.lessonId));
  if(state.removedKnowledgeNodeIds.includes(id) || !lessons.size)
    throw Error("学习点已变更，请刷新后重试。");
  const plan=removePoints(state,runtime,new Set([id]),edges);
  plan.draft.removedPositionIds=[...new Set([...(state.removedPositionIds??[]),...positions.map(row=>row.id)])];
  plan.details.unshift("从本课移除「"+title+"」？","移除 "+lessons.size+" 个课时内的安排。");
  return plan;
}

/** The editable runtime, including moves, determines which placements belong
 * to this chapter. Never transfer a deleted placement into another lesson. */
export function planCourseChapterRemoval(state:CourseAuthoringDraftState,runtime:CourseRuntimeData,id:string,edges:Edges) {
  const chapter=runtime.chapters.find(ch=>ch.id===id);
  if(!chapter || runtime.course.id!==state.courseId || state.removedChapterIds.includes(id))
    throw Error("章节已变更，请刷新后重试。");
  const lessons=new Set(runtime.lessons.filter(l=>l.chapterId===id).map(l=>l.id));
  const removed=runtime.curriculumCoverages.filter(row=>lessons.has(row.lessonId));
  const kept=runtime.curriculumCoverages.filter(row=>!lessons.has(row.lessonId));
  const finalPoints=new Set(removed.map(row=>row.nodeId));
  const count=finalPoints.size;
  for(const row of kept)finalPoints.delete(row.nodeId);
  const plan=removePoints(state,runtime,finalPoints,edges);
  const next=plan.draft;
  // Added/forked point metadata can only reference an actual surviving position.
  function remaining(nodeId:string,chapterId:string){
    if(chapterId!==id)return chapterId;
    const position=selectPrimaryCurriculumCoverage(kept.filter(row=>row.nodeId===nodeId),runtime.lessons);
    const destination=runtime.lessons.find(l=>l.id===position?.lessonId);
    if(!destination)throw Error("无法确认保留的学习点位置，请核对本章。");
    return destination.chapterId;
  }
  const chapterUpdates={...next.chapterUpdates};
  delete chapterUpdates[id];
  const draft:CourseAuthoringDraftState={
    ...withoutChapterHeader(next,id),chapterUpdates,
    // On reopen the saved projection can already contain a draft-only chapter.
    removedChapterIds:[...next.removedChapterIds,id],
    removedPositionIds:[...new Set([...(next.removedPositionIds??[]),...removed.map(row=>row.id)])],
    knowledgeChapterOverrides:Object.fromEntries(Object.entries(next.knowledgeChapterOverrides).filter(([,ch])=>ch!==id)),
    addedKnowledgeNodeIds:next.addedKnowledgeNodeIds.map(n=>({...n,chapterId:remaining(n.nodeId,n.chapterId)})),
    addedKnowledgeCandidates:next.addedKnowledgeCandidates.map(n=>({...n,chapterId:remaining(n.id,n.chapterId)})),
  };
  const details=[
    "从本课移除章节「"+chapter.title+"」？",
    "移除本章 "+lessons.size+" 个课时内的 "+removed.length+" 处安排。",
    finalPoints.size+" 个学习点将从本课移除，"+(count-finalPoints.size)+" 个学习点保留在其他章节。",
    ...plan.details,
  ];
  return {draft,details,consumers:plan.consumers};
}
