import { activityScope } from "@/shared/learning/courseGroups";
import { classSubmissionRecordStatus, filterRecordEvents, countEventsByType, summarizeEvents, paginateRecordEvents,
  decodeRecordCursor, dateKeyInTimeZone, compareRecordEventsDesc, RECORD_EVENT_TYPES, RECORD_RANGES,
  type RecordEvent, type RecordsResponse } from "@/shared/learning/records";
import { receiptUrl } from "@/features/course/classroom/receiptLinks";
import { need, now, type Classroom } from "./classroom";

export function receipts(room:Classroom){
  return room.student?room.data.submissions.filter(s=>room.rows.some(d=>d.id===s.delivery_id)).map(s=>{
    const d=need(room.rows.find(r=>r.id===s.delivery_id));
    const history=room.history(d.id);
    return {id:s.id,delivery:d.id,classId:d.classId,courseId:d.courseId,course:d.courseTitle,className:d.className,
      taskId:d.taskId,mode:d.mode,roundId:d.roundId,roundNumber:d.roundNumber,title:d.title,revision:d.revision,
      attempt:history.length-history.indexOf(s),status:s.status,time:s.created_at,withdrawnAt:s.withdrawn_at,
      feedback:s.feedback,reviewedAt:s.reviewed_at};
  }):[];
}

export function records(room:Classroom,q:URLSearchParams):RecordsResponse{
  const timeZone=q.get("tz")||"Asia/Shanghai",activity=q.get("activity"),stamp=now();
  const filters={timeZone,types:RECORD_EVENT_TYPES.filter(t=>q.get("types")?.split(",").includes(t)),
    courseId:q.get("courseId"),range:RECORD_RANGES.find(r=>r===q.get("range"))??"week",includeWithdrawn:q.get("history")==="1"};
  const events=receipts(room).filter(r=>!r.withdrawnAt||filters.includeWithdrawn).map((r):RecordEvent=>({
    type:"practice",id:"classwork:"+r.id,occurredAt:r.time,title:r.title,courseId:r.courseId,courseTitle:r.course,
    status:classSubmissionRecordStatus(r.status,!!r.withdrawnAt),meta:{activity:activityScope(r.courseId,r.taskId,r.classId),
      attemptNumber:r.attempt,roundNumber:r.roundNumber,className:r.className,taskRevision:r.revision,withdrawnAt:r.withdrawnAt??undefined},
    links:[{to:receiptUrl(r.delivery,r.id),kind:"classwork",label:"查看提交详情",state:{receiptOrigin:"records"}}],
  })).sort(compareRecordEventsDesc);
  const courses=new Map<string,RecordsResponse["courses"][number]>();
  for(const e of events)if(e.courseId && e.courseTitle){
    courses.set(e.courseId,{id:e.courseId,title:e.courseTitle,count:(courses.get(e.courseId)?.count??0)+1});
  }
  const source=activity?events.filter(e=>e.meta.activity===activity):events;
  const list=filterRecordEvents(source,filters,stamp,timeZone);
  const date=(e?:RecordEvent)=>e?dateKeyInTimeZone(e.occurredAt,timeZone):null;
  return {summary:summarizeEvents(events,stamp,timeZone),
    counts:countEventsByType(filterRecordEvents(source,{...filters,types:[]},stamp,timeZone)),
    courses:[...courses.values()],resultTotal:list.length,scope:{from:date(list[list.length-1]),to:date(list[0])},filters,
    ...paginateRecordEvents(list,decodeRecordCursor(q.get("cursor")),Number(q.get("limit")||20))};
}
