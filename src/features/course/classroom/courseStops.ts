import {courseFrontier,courseStatus,waitLabel,type CourseWait} from "../../../shared/learning/courseFrontier.js";
import type {ChapterLocation} from "../../../shared/learning/courseLocations.js";
import type { WindingStepInput } from "../immersive/courseTreeLayout";
import type { ClassCourseMap } from "./courseMap";
import {coursePlacements} from "./coursePlacements";

export type CourseStop = WindingStepInput & ChapterLocation & { nodeId: string; taskId?: string };

export function orderedCoverage(map: ClassCourseMap) {
  const sequence=coursePlacements(map);
  const last=new Map<string,string>();
  // A repeated location does not move the task to a different teaching step.
  const tasksByPoint=new Map<string,Set<string>>();
  for(const {node} of sequence){
    const tasks=tasksByPoint.get(node.id)??new Set<string>();
    for(const task of node.tasks)tasks.add(task.id);
    tasksByPoint.set(node.id,tasks);
  }
  for(const [id,tasks] of tasksByPoint)for(const task of tasks)last.set(task,id);
  return {sequence,last};
}

// The tree and the trail keep every authorized location. Only the teaching
// frontier, status and counts operate on distinct point identities.
export function courseStops(
  map: ClassCourseMap,
  learned: ReadonlySet<string>,
  role: "design" | "preview" | "learner",
  taskStates?: ReadonlyMap<string, string>,
  learning?: ReadonlySet<string>,
  _legacyPointsOnly = true,
  optional?: ReadonlySet<string>,
  waits?: Readonly<Record<string,CourseWait>>,
) {
  const sequence=coursePlacements(map);
  const groups=new Map<string,typeof sequence>();
  for(const place of sequence){
    const rows=groups.get(place.node.id)??[];
    rows.push(place);
    groups.set(place.node.id,rows);
  }
  const points=new Map([...groups].map(([id,places])=>{
    const required=places.flatMap(({node})=>node.tasks.filter(task=>task.required));
    const missing=!waits && role!=="design" && taskStates && required.length>0 &&
      !places.some(({node})=>node.readingRequired || node.requiredBaseMicro) && !map.courseMicro?.some(p=>p.pointId===id) &&
      required.every(task=>!taskStates.has(task.id));
    const wait:CourseWait|undefined=waits?.[id]??(missing?"issue":undefined);
    return [id,{id,complete:learned.has(id),optional:optional?.has(id),inProgress:learning?.has(id),wait}];
  }));
  const frontier=courseFrontier([...points.values()]);
  const placements=sequence.map(({node,chapterId,chapterTitle,chapterNumber,lessonId,positionId,viewId}):CourseStop=>{
    const {complete,optional,wait}=points.get(node.id)!;
    const current=role!=="design" && frontier.current?.id===node.id;
    return {chapterId,chapterTitle,chapterNumber,lessonId,positionId,id:viewId,nodeId:node.id,title:node.title,kind:"micro",learned:complete,requirement:optional?"optional":"required",
      status:complete?"done":current?"current":wait?"locked":"ready",
      stateLabel:role==="design"?"学习点":optional?"选学":complete?"已完成":wait?waitLabel[wait]:
        learning?.has(node.id)?"学习中":"未开始",
      meta:node.materials.length?node.materials.length+" 份材料":undefined};
  });
  const steps=placements.filter(step=>step.id===step.nodeId);
  const current=steps.find(s=>s.status==="current");
  return {steps,placements,current,waiting:frontier.waiting,courseStatus:courseStatus(frontier)};
}
