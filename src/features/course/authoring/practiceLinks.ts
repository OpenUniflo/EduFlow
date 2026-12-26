import type {CourseRuntimeData} from "../runtime/courseRuntime.js";
import type {ClassCourseMap} from "../classroom/courseMap.js";
import {UNASSIGNED_CHAPTER_ID,type CourseAuthoringDraftState} from "./courseAuthoringDraft.js";

export type PracticeLink={taskId:string;pointId:string};
export type PracticeMove={taskId:string;pointId:string;required:boolean;confirmed:true};

/** Only a practice-only location can have these links. An assessment
 * coverage remains a separate instructional and evaluation requirement. */
export function activePracticeLinks(runtime:CourseRuntimeData,links:readonly PracticeLink[]=[]){
  const points=new Set(runtime.curriculumCoverages.map(c=>c.nodeId));
  const placed=new Map(runtime.assignments.flatMap(task=>task.pointPlacement ? [[task.id,task.pointPlacement.nodeId] as const] : []));
  return links.filter(({taskId,pointId})=>{
    const target=placed.get(taskId);
    return target && points.has(target) && points.has(pointId) && target!==pointId;
  });
}

export function editionLinks(map:ClassCourseMap){
  const links=new Map<string,PracticeLink>();
  for(const point of map.chapters.flatMap(ch=>ch.nodes))for(const taskId of point.practiceLinks??[])
    links.set(JSON.stringify([taskId,point.id]),{taskId,pointId:point.id});
  return [...links.values()];
}

export function practiceMoveOptions(runtime:CourseRuntimeData,state:CourseAuthoringDraftState,taskId:string){
  const task=runtime.assignments.find(t=>t.id===taskId);
  const from=runtime.assignmentCoverages.filter(c=>c.assignmentId===taskId);
  const source=new Set(from.map(c=>c.nodeId));
  if(!task || task.pointPlacement || source.size<2 || source.size!==from.length ||
    from.some(c=>!c.id || !runtime.curriculumCoverages.some(p=>p.nodeId===c.nodeId)))return;
  const chapters=new Set(runtime.chapters.filter(ch=>ch.id!==UNASSIGNED_CHAPTER_ID &&
    (!state.openChapterIds || state.openChapterIds.includes(ch.id))).map(ch=>ch.id));
  const lessons=new Set(runtime.lessons.filter(l=>chapters.has(l.chapterId)).map(l=>l.id));
  const available=new Set(runtime.curriculumCoverages.filter(c=>lessons.has(c.lessonId)).map(c=>c.nodeId));
  // A new independent point or an existing practice-only position. Never
  // infer a primary from order, title, role, or a user's knowledge state.
  const authored=new Set(state.addedKnowledgeCandidates.filter(p=>typeof p.title==="string" && p.title.trim() && !p.copiedFrom).map(p=>p.id));
  for(const other of runtime.assignments)if(other.pointPlacement)authored.add(other.pointPlacement.nodeId);
  const targets=[...available].filter(id=>authored.has(id) && !source.has(id) &&
    !runtime.assignmentCoverages.some(c=>c.nodeId===id));
  return {task,from,targets};
}

/** The authenticated service replays this edit against the last saved
 * revision. No other task, edge or assessment term changes in the edit. */
export function movePractice(runtime:CourseRuntimeData,state:CourseAuthoringDraftState,move:PracticeMove){
  const options=practiceMoveOptions(runtime,state,move.taskId);
  if(!move.confirmed || !options?.targets.includes(move.pointId))return;
  const pointPlacement={nodeId:move.pointId,required:move.required};
  return {
    ...state,
    assignments:runtime.assignments.map(t=>t===options.task ? {...t,pointPlacement} : t),
    assignmentCoverages:runtime.assignmentCoverages.filter(c=>c.assignmentId!==move.taskId),
    practiceLinks:[...(state.practiceLinks??[]).filter(link=>link.taskId!==move.taskId),
      ...options.from.map(c=>({taskId:move.taskId,pointId:c.nodeId}))],
  };
}
