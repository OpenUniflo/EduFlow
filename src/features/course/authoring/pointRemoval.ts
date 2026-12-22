import {affectedTasks} from "./assignmentEdit";
import {removeCourseKnowledge,type CourseAuthoringDraftState} from "./courseAuthoringDraft";
import type {CourseRuntimeData} from "../runtime/courseRuntime";
import type {ClassCourseMap} from "../classroom/courseMap";

/** Remove a course placement only. Preserve the underlying library, assignment
 * definitions, publications and history. Disconnected tasks remain drafts. */
export function planPointRemoval(state:CourseAuthoringDraftState,runtime:CourseRuntimeData,map:ClassCourseMap,id:string) {
  const point=map.chapters.flatMap(c=>c.nodes).find(n=>n.id===id);
  if(!point || (!state.addedKnowledgeCandidates.some(n=>n.id===id) && !state.addedKnowledgeNodeIds.some(n=>n.nodeId===id)))
    throw Error("学习点已变更，请刷新后重试。");
  return planCoursePointRemoval(state,runtime,id,point.title,map.relations??[]);
}

/** Use the editable runtime for both course editors. A drawn point can appear
 * in several lessons, and a practice-only placement has no mastery coverage. */
export function planCoursePointRemoval(state:CourseAuthoringDraftState,runtime:CourseRuntimeData,
  id:string,title:string,edges:readonly {source:string;target:string}[]) {
  if(state.removedKnowledgeNodeIds.includes(id) || !runtime.curriculumCoverages.some(row=>row.nodeId===id))
    throw Error("学习点已变更，请刷新后重试。");
  if(state.microPaths?.some(path=>path.knowledgeId===id))
    throw Error("此学习点还有课程微学习，请先处理关联的微学习。");
  const relations=edges.filter(edge=>edge.target===id || edge.source===id);
  const materials=new Set(runtime.materialKnowledgeCoverages.filter(row=>row.nodeId===id).map(row=>row.materialId));
  const lessons=new Set(runtime.curriculumCoverages.filter(row=>row.nodeId===id).map(row=>row.lessonId));
  const coverages=runtime.assignmentCoverages.filter(c=>c.nodeId!==id);
  const tasks=runtime.assignments.filter(task=>task.pointPlacement?.nodeId===id ||
    runtime.assignmentCoverages.some(row=>row.nodeId===id && row.assignmentId===task.id));
  const affected=new Set(tasks.map(task=>task.id));
  const detached=new Set([...affected].filter(task=>!coverages.some(c=>c.assignmentId===task)));
  const consumers=affectedTasks(runtime.assignments,runtime.assignmentDependencies,detached);
  const next=removeCourseKnowledge(state,id);
  function omit<T>(record:Record<string,T>|undefined) {
    if(!record) return;
    const result={...record};
    delete result[id];
    return result;
  }
  const draft:CourseAuthoringDraftState={
    ...next,pointReferences:omit(state.pointReferences),learningNotes:omit(state.learningNotes),
    manualNodePositions:omit(state.manualNodePositions)??{},
    knowledgeOrder:state.knowledgeOrder?.filter(n=>n!==id),
    readingSeconds:omit(state.readingSeconds),
    requiredReadings:state.requiredReadings?.filter(n=>n!==id),
    addedLinks:state.addedLinks.filter(link=>link.nodeId!==id),
    assignmentCoverages:coverages,
    assignments:runtime.assignments.map(task=>task.pointPlacement?.nodeId===id ? {...task,pointPlacement:undefined} : task),
  };
  const details=[
    "从本课移除「"+title+"」？",
    "已发布版本、原学习点、材料库和历史提交保留。",
    "移除 "+lessons.size+" 个课时内的安排、关联材料 "+materials.size+" 项、学习前置关系 "+relations.length+" 条。",
    ...tasks.map(task=>task.title+" · "+(detached.has(task.id)?"将转为未安排的草稿":"保留其他学习点的位置")),
    ...consumers.map(task=>"请在发布前核对「"+task.title+"」的前置任务或输出引用。"),
  ];
  return {draft,details,consumers};
}
