import {waitLabel} from "../../../shared/learning/courseFrontier.js";
import { compileOutputBindings } from "../learningPoints/outputContract.js";
import { taskOperations, taskPrerequisite, validateReleasePlan, type Operation, type Prerequisite } from "../learningPoints/dependencies.js";
import type { ClassCourseMap } from "./courseMap";
import type { StudentDelivery } from "./model";

export type IssuedMicro = {
  sourceCourseId?:string;
  pointId:string; id:string; revision:number; title:string;
  required:boolean; available:boolean; started:boolean; completedAt?:number;
};

/** A course grant has no assignment ID, work or receipt. */
export type CourseAccess = Pick<StudentDelivery,
  "id" | "courseId" | "classId" | "courseTitle" | "className" | "revision" | "publishedAt"> & { externalBlocks?:string[]; readings?:Record<string,number>; micro?:IssuedMicro[];
    knowledgeRequirements?:Record<string,"required"|"unknown"> };

/** Only author-visible, executable Micro paths count. A bare attachment
 * or an excluded draft task cannot make an empty position publishable. */
export function releaseContent(map: ClassCourseMap, micro: ReadonlySet<string> = new Set()) {
  const emptyPoints = new Set<string>();
  let canPublishReading = false;
  for (const chapter of map.chapters) for (const point of chapter.nodes) {
    if (point.content.trim() || (micro.has(point.id) && (point.revisionId || map.courseMicro?.some(p=>p.pointId===point.id && p.draftId)))) canPublishReading = true;
    else if (!point.tasks.length) emptyPoints.add(point.title || chapter.title);
  }
  return {canPublishReading, emptyPoints: [...emptyPoints]};
}

export type ClassPointAudience = {
  points: {id:string;title:string}[];
  counts: {classId:string;pointId:string;visible:number}[];
};

/** Report new access within each class. A student enrolled in two classes
 * receives two separate grants. Multiple placements do not add recipients. */
export function newPointAudience(audience:ClassPointAudience,classId:string,size:number){
  const seen=new Map(audience.counts.filter(row=>row.classId===classId).map(row=>[row.pointId,row.visible]));
  return [...new Map(audience.points.map(point=>[point.id,point])).values()].flatMap(point=>{
    const count=size-(seen.get(point.id)??0);
    return count>0 ? [{...point,count}] : [];
  });
}

/** Compile factual hard gates only. A point's own work can run before the point
 * is complete. No chapter order or recommended route becomes a prerequisite. */
type ReleaseTask = Parameters<typeof compileOutputBindings>[0][number] & {prerequisites:readonly string[]};
export function releaseIssues(map:ClassCourseMap,tasks:readonly ReleaseTask[],learnable?:ReadonlySet<string>) {
  const structural:string[]=[];
  const chapters=new Set<string>();
  if(!map.chapters.length) structural.push("empty-course");
  for(const chapter of map.chapters){
    if(!chapter.nodes.length || !chapter.id || chapters.has(chapter.id)) structural.push("chapter:"+chapter.id);
    chapters.add(chapter.id);
    for (const point of chapter.nodes) {
      if(!point.id || !point.title.trim()) structural.push("point:"+point.id);
      // A task can itself be a valid activity, but cannot establish the
      // knowledge facts required to start that same assessment.
      if(learnable && !learnable.has(point.id))for(const task of point.tasks){
        if(!task.practiceOnly)structural.push("learning:"+JSON.stringify([task.id,point.id]));
      }
    }
  }
  const positions = map.chapters.flatMap(chapter=>chapter.nodes.map(point=>({
    ...point, requiredPath:point.requiredBaseMicro || map.courseMicro?.some(p=>p.pointId===point.id && p.required),
  })));
  return [...new Set([...structural,...positionIssues(positions,map.relations??[],tasks)])];
}

type ReleasePoint = {
  id:string; requiredPath?:boolean; readingRequired?:boolean; legacyKnowledge?:boolean;
  tasks:readonly {id:string;required?:boolean;practiceOnly?:boolean;completionCriterion?:"submitted"|"accepted"}[];
};

/** Called by both public and classroom adapters, after resolving the same revision. */
export function positionIssues(points:readonly ReleasePoint[], relations:readonly import("./courseMap").CourseMapRelation[],
  tasks:readonly ReleaseTask[]) {
  const operations:Operation[]=[];
  const prerequisites:Prerequisite[]=[];
  const positions=new Map<string,Set<string>>();
  const requiredTasks=new Set<string>();
  const hasBase=new Set<string>();
  const assessable=new Map<string,Set<string>>();
  const requirements=new Map<string,Set<string>>();
  const issues=new Set<string>();
  for(const point of points) {
    const requiredPath=point.requiredPath;
    if(point.readingRequired || requiredPath || point.legacyKnowledge) hasBase.add(point.id);
    if(requiredPath) for(const task of point.tasks) if(task.required && !task.practiceOnly) {
      const ids=assessable.get(point.id)??new Set<string>();
      ids.add(task.id);
      assessable.set(point.id,ids);
    }
    const required=requirements.get(point.id)??new Set<string>();
    for(const task of point.tasks){
      const linked=positions.get(task.id)??new Set<string>();
      linked.add(point.id);
      positions.set(task.id,linked);
      if(task.completionCriterion!==undefined && !["submitted","accepted"].includes(task.completionCriterion))
        issues.add("criterion:"+task.id);
      if(task.required) requiredTasks.add(task.id);
      if(task.required) required.add((task.completionCriterion==="accepted"?"pass:":"submit:")+task.id);
    }
    requirements.set(point.id,required);
  }
  for(const [pointId,required] of requirements){
    const start="start:"+pointId;
    if (assessable.has(pointId)) {
      const passes=[...assessable.get(pointId)!].map(id=>"pass:"+id);
      operations.push({id:"master:"+pointId,pointId,kind:"master",required:true,after:[start,...passes]});
    }
    operations.push({id:start,pointId,kind:"start",required:true,after:[]},
      {id:"complete:"+pointId,pointId,kind:"complete",required:hasBase.has(pointId) || required.size>0,after:[start,...required]});
  }
  for(const task of tasks){
    const linked=[...(positions.get(task.id)??[])];
    if(!linked.length) issues.add("unplaced:"+task.id);
    operations.push(...taskOperations(task.id,linked[0],requiredTasks.has(task.id),linked.map(id=>"start:"+id)));
    for(const source of task.prerequisites) prerequisites.push(taskPrerequisite(source,task.id));
  }
  for(const edge of relations) if(edge.strength==="hard") {
    const condition=edge.condition ?? {kind:"completed"};
    if (condition.kind==="accepted" && !positions.get(condition.taskId)?.has(edge.source))
      issues.add("prerequisite:pass:"+condition.taskId);
    const source = condition.kind==="accepted" ? "pass:"+condition.taskId :
      (condition.kind==="mastered" ? "master:" : "complete:")+edge.source;
    prerequisites.push({source,target:"start:"+edge.target,hard:true});
  }
  const ports=compileOutputBindings(tasks);
  for(const issue of ports.issues) issues.add(issue);
  for(const issue of validateReleasePlan({operations,prerequisites,...ports})) issues.add(issue);
  return [...issues];
}

export type PointTimes = {baseCompletedAt?:number; completedAt?:number; recognizedAt?:number;
  baseTimeUnknown?:boolean;completionTimeUnknown?:boolean};

export function pointTimeLabel(times?:PointTimes,format=(value:number)=>new Date(value).toLocaleString("zh-CN",{hour12:false})) {
  if(!times) return "";
  const {baseCompletedAt,completedAt,recognizedAt}=times;
  return [
    baseCompletedAt!==undefined ? "基础学习完成于 "+format(baseCompletedAt) : times.baseTimeUnknown?"基础完成时间依据不足":"",
    completedAt!==undefined ? "完成于 "+format(completedAt) : times.completionTimeUnknown?"本课完成时间依据不足":"",
    recognizedAt!==undefined ? "本课认定于 "+format(recognizedAt) : completedAt!==undefined || times.completionTimeUnknown?"本课认定时间依据不足":"",
  ].filter(Boolean).join(" · ");
}

export type ClassPointSummary = {
  courseStatus?:import("../../../shared/learning/courseFrontier").CourseStatus;
  nextPointId?:string;
  nextTaskId?:string;
  nextPractice?:import("./classNextPractice").ClassNextPractice;
  waits?:Record<string,import("../../../shared/learning/courseFrontier").CourseWait>;
  baseMastered?:string[];
  microDue?:string[];
  practiceDue?:string[];
  returned?:string[];
  times?:Record<string,PointTimes>;
  blocked?:string[];
  references?:string[];
  learned:string[];
  learning:string[];
  optional:string[];
  pending:string[];
  awaitingReview?:string[];
};

/** Use the same scoped state for Atlas, course reading and assistant context.
 * Mastery is only a fact from the learner-state policy, never inferred here. */
export function classPointLabel(progress:Partial<ClassPointSummary>|undefined,id:string) {
  if(!progress) return "";
  const mastered=progress.baseMastered?.includes(id);
  if(progress.learned?.includes(id)) return mastered ? "已掌握" : "已完成";
  // pending and awaitingReview describe individual requirements. Only the
  // point's action decision tells us whether all remaining work must wait.
  const wait=progress.waits?.[id];
  const legacy=!progress.courseStatus && !progress.waits;
  const state=progress.optional?.includes(id) ? "选学"
    : wait ? waitLabel[wait]
    : progress.blocked?.includes(id) ? "前置未完成"
    : progress.returned?.includes(id) ? "需修改"
    : legacy && progress.pending?.includes(id) ? "待发放"
    : legacy && progress.awaitingReview?.includes(id) ? "待评价"
    : progress.microDue?.includes(id) ? "本课待补小练习"
    : progress.practiceDue?.includes(id) ? "本课待补实践"
    : progress.learning?.includes(id) ? "学习中" : "未开始";
  return mastered ? "基础已掌握 · "+state : state;
}
