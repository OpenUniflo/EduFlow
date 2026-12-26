import type {NavigationPlan} from "@/shared/learning/navigation";
import {matchesLocation,positionLinks,locationParams,type ChapterLocation,type PracticeLocation} from "@/shared/learning/courseLocations";
import {practiceDestination} from "@/shared/learning/practiceLink";
import {issuedPositions, pointAddresses} from "../classroom/coursePlacements";
import type {CourseRuntimeData} from "../runtime/courseRuntime";

/** A suggestion is only a request to resolve the same item again.
 * It cannot authorize a submission or substitute an unrequested edition. */
export type PracticeAdvice={edition:string;point:string;direct?:boolean} & Partial<ChapterLocation>;

export function adviceOrigin(address:PracticeAdvice) {
  return {edition:address.edition,point:address.point,chapter:address.chapterId??"",
    lesson:address.lessonId,position:address.positionId};
}

export function adviceKey(address?:PracticeAdvice){
  return address?JSON.stringify([address.edition,address.point,address.chapterId,address.lessonId,address.positionId,!!address.direct]):"";
}

export function practiceAddressPath(courseId:string,assignmentId:string,address:PracticeAdvice){
  const base=practiceDestination({kind:"platform",courseId,assignmentId});
  const params=new URLSearchParams({edition:address.edition,point:address.point,
    ...(address.chapterId?locationParams({...address,chapterId:address.chapterId}):{}),...(address.direct?{}:{recommended:"1"})});
  return base+"?"+params;
}

export function practiceAdvice(plan:Pick<NavigationPlan,"courseRevision"|"nextAction">,place?:Partial<ChapterLocation>):PracticeAdvice{
  return {edition:plan.courseRevision??"",point:plan.nextAction.nodeId??"",...place};
}

function taskAtPoint(runtime:CourseRuntimeData,taskId:string,pointId:string){
  const task=runtime.assignments.find(a=>a.id===taskId);
  return !!task && (task.pointPlacement?task.pointPlacement.nodeId===pointId:
    runtime.assignmentCoverages.some(c=>c.assignmentId===taskId && c.nodeId===pointId));
}

export function assignedPracticePlaces(runtime:CourseRuntimeData,taskId:string,pointId:string,source:"explicit"|"advice"="advice"):PracticeLocation[]{
  if(!taskAtPoint(runtime,taskId,pointId))return [];
  if(runtime.editionMap) {
    const issued=issuedPositions(runtime.editionMap);
    // Explicit older addresses were issued from position and assignment
    // coverage. Suggestions also require the issued task at this point.
    return source==="explicit"?issued.byPoint.get(pointId)??[]:issued.byTask.get(taskId)?.filter(p=>p.pointId===pointId)??[];
  }
  const chapters=new Map([...runtime.chapters].sort((a,b)=>a.order-b.order).map((c,i)=>[c.id,i+1]));
  return pointAddresses(runtime).flatMap(p=>{
    const chapterNumber=chapters.get(p.chapterId);
    return p.id===pointId && chapterNumber?[{pointId,chapterId:p.chapterId,chapterTitle:p.chapter,chapterNumber,
      lessonId:p.lessonId,lessonTitle:p.lesson,positionId:p.positionId}]:[];
  });
}

export function platformNextPractice(runtime:CourseRuntimeData,plan:NavigationPlan,request?:PracticeAdvice){
  const {courseId,courseRevision,nextAction}=plan;
  const {nodeId,resourceId}=nextAction;
  if(runtime.course.id!==courseId || !courseRevision || runtime.revision!==courseRevision ||
    nextAction.resourceKind!=="assignment" || !resourceId || !nodeId ||
    request && (courseRevision!==request.edition || request.point!==nodeId))return;
  const task=runtime.assignments.find(a=>a.id===resourceId);
  if(!task?.title)return;
  const places=assignedPracticePlaces(runtime,resourceId,nodeId).filter(p=>!request || matchesLocation(p,request));
  if(!places.length)return;
  const labels=positionLinks(places,{courseId,edition:courseRevision,taskId:resourceId});
  return {title:task.title,action:nextAction.cta??"打开实践任务",courseId,assignmentId:resourceId,
    links:places.map((place,i)=>{
      const origin={edition:courseRevision,point:nodeId,chapterId:place.chapterId,lessonId:place.lessonId,positionId:place.positionId};
      return {label:labels[i].label,returnTo:labels[i].to,path:practiceAddressPath(courseId,resourceId,origin),origin};
    })};
}

