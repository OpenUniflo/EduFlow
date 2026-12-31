import {directoryPointPath} from "../../../shared/learning/courseLocations.js";
export {directoryPointPath,courseEditionLabel} from "../../../shared/learning/courseLocations.js";
import type { StudentCourseGroup } from "./courseCatalog";
import type { ClassCourseCount } from "./useStudentCourseCatalog";
import type { ClassReceiptSummary } from "./receiptLinks";
import { currentDeliveries } from "../../../shared/learning/deliveryVersion.js";
import { practiceDestination } from "../../../shared/learning/practiceLink.js";

export type DirectoryItem = {
  id:string; title:string; meta:string; path:string; courseId:string; course:string; revision:string|number;
  kind:"course"|"task"|"knowledge"|"material"; updatedAt?:string; personal?:boolean; materialId?:string;
  className?:string; classEntryId?:string; classPointId?:string; classDeliveryId?:string; classReceiptId?:string;
  round?:number; chapter?:string; chapterId?:string; lesson?:string;lessonId?:string;positionId?:string; pointId?:string; assignmentId?:string; attemptId?:string;
};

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
    const names=new Map<string,string[]>();
    const nameKey=(d:StudentCourseGroup["deliveries"][number])=>JSON.stringify([d.revision,d.roundNumber??1,d.title]);
    for(const row of group.deliveries){
      const key=nameKey(row);
      const matches=names.get(key)??[];
      matches.push(row.taskId);
      names.set(key,matches);
    }
    for(const d of group.deliveries){
      const previous=!current.has(d.id);
      if(previous && !history)continue;
      const round=d.roundNumber??1;
      // The preview comes from this learner's frozen issue. A stable ordinal
      // keeps two identical briefs distinguishable without exposing task IDs.
      const namesakes=names.get(nameKey(d))!;
      const qualifier=namesakes.length>1 ?
        ["同名任务 "+(namesakes.sort().indexOf(d.taskId)+1), d.taskSummary].filter(Boolean).join(" · ") : "";
      const task:DirectoryItem={...course,id:"classwork:"+d.id,title:d.title,kind:"task",updatedAt:d.publishedAt,
        course:d.courseTitle,revision:d.revision,round,classEntryId:d.id,classDeliveryId:d.id,
        meta:[qualifier,d.className,"第 "+d.revision+" 版",d.courseTitle,"第 "+round+" 轮",previous?"历史轮次":""].filter(Boolean).join(" · "),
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

/** Older assistant chips contain unescaped ids. Compare against complete
 * authorized values, never split on ":" or pick the first collision. */
export function selectedDirectoryItem(items:readonly DirectoryItem[],id:string) {
  const legacy=/^(course|task|material):/.test(id);
  const matches=items.filter(item=>{
    if(!legacy)return item.id===id;
    if(item.classEntryId || item.attemptId)return false;
    const prefix=item.kind+":"+item.courseId;
    if(item.kind==="course")return prefix===id;
    if(item.kind==="material" || item.kind==="task")
      return prefix+":"+(item.materialId??item.assignmentId)===id;
    return false;
  });
  return matches.length===1?matches[0]:undefined;
}

export const mentionReference=(id:string)=>directoryReference(id) || /^(course|task|material|knowledge):/.test(id);
export const directoryReference=(value:string)=>/^(classwork|classcourse|classpoint|classreceipt|learning):/.test(value);
