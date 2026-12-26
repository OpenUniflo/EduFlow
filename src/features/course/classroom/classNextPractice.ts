import {matchesLocation,matchesOrigin,positionLinks,practiceOrigin,
  type PracticeLocation,type ChapterLocation} from "../../../shared/learning/courseLocations.js";
import {issuedPositions} from "./coursePlacements.js";
import type {ClassCourseMap} from "./courseMap.js";
import type {CourseAccess} from "./courseRelease.js";
import type {StudentDelivery} from "./model.js";

export type ClassNextPractice={
  accessId:string; classId:string; courseId:string; revision:number;
  taskId:string; deliveryId:string; roundId:string; roundNumber:number;
  pointId:string; title:string; action:string; places:PracticeLocation[];
};

/** Attach only the authorized issue selected by the shared point decision.
 * A map label, a previous edition or a chapter link never authorize a task. */
export function issuedNextPractice(map:ClassCourseMap,grant:CourseAccess,pointId:string,
  row:{id:string;taskId:string;title?:string;revision:number;roundId?:string;roundNumber?:number},action:string):ClassNextPractice|undefined {
  if(!row.title || !row.roundId || !row.roundNumber || row.revision!==grant.revision)return;
  const places=issuedPositions(map).byTask.get(row.taskId)?.filter(place=>place.pointId===pointId);
  if(!places?.length)return;
  return {accessId:grant.id,classId:grant.classId,courseId:grant.courseId,revision:grant.revision,
    taskId:row.taskId,deliveryId:row.id,roundId:row.roundId,roundNumber:row.roundNumber,
    title:row.title,action,pointId,places};
}

export function classNextLinks(next:ClassNextPractice,selected?:Partial<ChapterLocation>){
  const same=selected && next.places.filter(place=>matchesLocation(place,selected));
  const places=same?.length?same:next.places;
  const params=new URLSearchParams({task:next.deliveryId,nextRound:next.roundId,edition:String(next.revision)});
  return positionLinks(places,{deliveryId:next.accessId,taskId:next.taskId}).map((link,index)=>({
    label:link.label,path:link.to+"&"+params,place:places[index],
  }));
}

/** A recommendation is distinct from an explicit historical task link.
 * Validate every part of its address before mounting the editable task. */
export function sameClassTarget(params:URLSearchParams,grant:CourseAccess|undefined,current:StudentDelivery|undefined){
  if(!grant || !current || grant.courseId!==current.courseId || grant.classId!==current.classId ||
    grant.revision!==current.revision || params.get("nextRound")!==current.roundId ||
    params.get("station")!=="assignment:"+current.taskId || params.get("task")!==current.id ||
    ["nextRound","station","task","edition"].some(key=>params.getAll(key).length!==1) ||
    ["receipt","receiptId","item"].some(key=>params.has(key)))return false;
  return params.get("edition")===String(grant.revision);
}

export function matchesRecommendation(params:URLSearchParams,grant:CourseAccess,current:StudentDelivery,next?:ClassNextPractice){
  const origin=practiceOrigin(params);
  return origin?.edition===String(grant.revision) && next?.accessId===grant.id && next.deliveryId===current.id && next.taskId===current.taskId &&
    next.roundId===current.roundId && next.places.filter(place=>matchesOrigin(place,origin)).length===1;
}
