import {locationParams,type ChapterLocation} from "../../../shared/learning/courseLocations.js";
import type { StudentCourseGroup } from "./courseCatalog";
import type { ClassCourseCount } from "./useStudentCourseCatalog";
import type { ClassReceiptSummary } from "./receiptLinks";
import { currentDeliveries } from "../../../shared/learning/deliveryVersion.js";
import { practiceDestination } from "../../../shared/learning/practiceLink.js";

export type DirectoryItem = {
  id:string; title:string; meta:string; path:string; courseId:string; course:string; revision:string|number;
  kind:"course"|"task"|"knowledge"; updatedAt?:string;
  className?:string; classEntryId?:string; classPointId?:string; classDeliveryId?:string; classReceiptId?:string;
  round?:number; chapter?:string; chapterId?:string; lesson?:string;lessonId?:string;positionId?:string; pointId?:string; assignmentId?:string; attemptId?:string;
};

export function directoryPointPath(coursePath:string,point:string,place?:Partial<ChapterLocation>,edition?:string){
  return coursePath+"?"+new URLSearchParams({point,...(place?.chapterId?locationParams({...place,chapterId:place.chapterId}):{}),
    ...(edition?{edition}:{})});
}

export function courseEditionLabel(revision?:string){
  if(!revision)return "";
  return /^(?:v)?\d+(?:\.\d+)*$/.test(revision)?"第 "+revision.replace(/^v/,"")+" 版":"获授权版本";
}

export function matchesDirectory(item:DirectoryItem,query:string) {
  const text=[item.title,item.meta].join(" ").toLocaleLowerCase();
  return query.toLocaleLowerCase().trim().split(/\s+/).every(term=>text.includes(term));
}

export function directoryMention({id,kind,title,meta,path}:DirectoryItem) {
  return {id,kind,label:title,meta,value:id,path};
}

/** A course opens its current grant. Each previous round and submission has
 * its own address and remains distinct from the current task. */
export function classSearchItems(groups:StudentCourseGroup[], counts:ClassCourseCount[], details:boolean,
  history?:ClassReceiptSummary[]):DirectoryItem[] {
  const items:DirectoryItem[]=[];
  const byDelivery=new Map<string,DirectoryItem>();
  for(const group of groups){
    const {courseTitle,className,revision,deliveryId,courseId}=group;
    const count=counts.find(c=>c.classId===group.classId && c.courseId===courseId && c.revision===revision);
    const course:DirectoryItem={id:"classcourse:"+deliveryId,kind:"course",title:courseTitle,course:courseTitle,
      classEntryId:deliveryId,courseId,className,revision,meta:className+" · 第 "+revision+" 版",
      path:"/classwork/"+encodeURIComponent(deliveryId)+"/course",updatedAt:group.deliveredAt};
    items.push(course);
    if(!details)continue;
    for(const place of count?.sections??[]){
      const {id,title,chapter,chapterId,lesson,lessonId,positionId}=place;
      const key=[deliveryId,chapterId,id,lessonId,positionId].filter(Boolean);
      items.push({...course,id:"classpoint:"+JSON.stringify(key),kind:"knowledge",classPointId:id,
        chapter,chapterId,lesson,lessonId,positionId,title,
        meta:[course.meta,courseTitle,chapter,lesson].filter(Boolean).join(" · "),path:directoryPointPath(course.path,id,place)});
    }
    const current=new Set(currentDeliveries(group.deliveries).map(task=>task.id));
    for(const d of group.deliveries){
      const previous=!current.has(d.id);
      if(previous && !history)continue;
      const round=d.roundNumber??1;
      const task:DirectoryItem={...course,id:"classwork:"+d.id,title:d.title,kind:"task",updatedAt:d.publishedAt,
        course:d.courseTitle,revision:d.revision,round,classEntryId:d.id,classDeliveryId:d.id,
        meta:[d.className,"第 "+d.revision+" 版",d.courseTitle,"第 "+round+" 轮",previous?"历史轮次":""].filter(Boolean).join(" · "),
        path:practiceDestination({kind:"class",deliveryId:d.id})};
      items.push(task);
      byDelivery.set(d.id,task);
    }
  }
  for(const r of history??[]){
    const task=byDelivery.get(r.delivery);
    if(!task || r.withdrawnAt)continue;
    items.push({...task,id:"classreceipt:"+r.id,classReceiptId:r.id,updatedAt:r.time,
      meta:task.meta+" · 第 "+r.attempt+" 次提交",path:practiceDestination({kind:"class",deliveryId:r.delivery,receiptId:r.id})});
  }
  return items;
}

export const directoryReference=(value:string)=>/^(classwork|classcourse|classpoint|classreceipt|learning):/.test(value);
