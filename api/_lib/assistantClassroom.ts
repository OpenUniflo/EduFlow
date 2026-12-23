import {inputStatus,type OutputReference} from "../../src/features/course/learningPoints/outputContract.js";
import {classPointLabel} from "../../src/features/course/classroom/courseRelease.js";
import { z } from "zod";
import { data, deliveryFor, missing, studentCatalog, type DB } from "./classStudent.js";
import { readClassCourseCounts } from "./classCourseGraph.js";
import { planCPreview } from "./planCPreview.js";
import { receiptUrl } from "../../src/features/course/classroom/receiptLinks.js";
import type { OutputVersion } from "../../src/features/course/learningPoints/outputSnapshot.js";

export const classSelection = z.object({
  classEntryId:z.union([z.uuid(),z.string().startsWith("access-").refine(id=>z.uuid().safeParse(id.slice(7)).success)]),
  classDeliveryId:z.uuid().optional(), classReceiptId:z.uuid().optional(), classPointId:z.string().min(1).max(240).optional(),
});
type Selection=z.infer<typeof classSelection>;

export function inputAvailability(links:OutputReference[], rows:OutputVersion[]|undefined) {
  return inputStatus(links,rows && new Set(links.filter(link=>rows.some(row=>
    row.task_id===link.taskId && row.output_id===link.outputId)).map(link=>link.input)));
}

export async function classMentions(db:DB,actor:string) {
  if(!planCPreview())throw missing();
  const {access,deliveries}=await studentCatalog(db,actor,false);
  return [...access??[],...deliveries].map(entry=>{
    const task="taskId" in entry ? entry : undefined;
    const value="classwork:"+entry.id;
    return {id:value,value,kind:task?"task" as const:"course" as const,label:task?.title??entry.courseTitle,
      meta:[entry.className,task?entry.courseTitle:"班级课程","版本 "+entry.revision,
        task?"第 "+task.roundNumber+" 轮":null].filter(Boolean).join(" · ")};
  });
}

export async function findClasswork(db:DB,actor:string,query:string) {
  if(!planCPreview()) throw missing();
  const {access,deliveries}=await studentCatalog(db,actor,false);
  const matches=[...access??[],...deliveries].flatMap(row=>{
    const task="taskId" in row ? row : undefined;
    const words=[row.className,row.courseTitle,task?.title].join(" ").toLowerCase();
    if(!query.toLowerCase().trim().split(/\s+/).every(word=>words.includes(word)))return [];
    return [{classEntryId:row.id,className:row.className,course:row.courseTitle,revision:row.revision,
      ...(task?{classDeliveryId:row.id,task:task.title,round:task.roundNumber}:{}),
      path:"/classwork/"+row.id+"/course"+(task?"?task="+row.id:"")}];
  });
  return {total:matches.length,matches:matches.slice(0,20)};
}

/** Re-resolve every identity on this turn. Only the selected receipt is eligible
 * for feedback. No artifact, private output value, starter or answer key leaves here. */
export async function readAssistantClasswork(db:DB,actor:string,input:Selection) {
  if(!planCPreview()) throw missing();
  const {classEntryId,classPointId,classDeliveryId,classReceiptId}=classSelection.parse(input);
  const {access,deliveries}=await studentCatalog(db,actor,false);
  const entry=[...access??[],...deliveries].find(r=>r.id===classEntryId);
  if(!entry)throw missing();
  const same=(r:{courseId:string;classId:string})=>entry.courseId===r.courseId && entry.classId===r.classId;
  const course={className:entry.className,course:entry.courseTitle,revision:entry.revision};
  if(!classDeliveryId){
    if(classReceiptId)throw missing();
    const grant=access?.find(r=>same(r)&&r.revision===entry.revision);
    if(!grant) {
      if(classPointId)throw missing();
      return course;
    }
    const [count]=await readClassCourseCounts(db,actor,deliveries.filter(r=>same(r)&&r.revision<=grant.revision),[grant]);
    if(!count || count.revision!==entry.revision)throw missing();
    const point=classPointId ? count.sections?.find(s=>s.id===classPointId) : undefined;
    if(classPointId && !point)throw missing();
    const next=count.sections?.find(item=>item.id===count.points?.nextPointId);
    return {...course,...(next?{nextPoint:{title:next.title,chapter:next.chapter}}:{}),requiredPoints:count.knowledgeCount,learned:count.learnedCount,
      ...(point?{point:{title:point.title,chapter:point.chapter,completed:count.points?.learned.includes(point.id),
        status:classPointLabel(count.points,point.id),baseMastered:count.points?.baseMastered?.includes(point.id)??false,
        times:count.points?.times?.[point.id],
        prerequisiteBlocked:count.points?.blocked?.includes(point.id)??false,
        pendingRelease:count.points?.pending.includes(point.id),awaitingReview:count.points?.awaitingReview?.includes(point.id),
        optional:count.points?.optional.includes(point.id)}}:{})};
  }
  const row=deliveries.find(d=>same(d)&&d.id===classDeliveryId);
  if(!row)throw missing();
  const d=await deliveryFor(db,actor,row.id);
  const receipt=classReceiptId ? data(await db.from("class_task_submissions")
    .select("id,status,created_at,feedback,withdrawn_at").eq("delivery_id",row.id).eq("id",classReceiptId).maybeSingle()) : d.latest;
  if(classReceiptId && !receipt)throw missing();
  const links=d.task.outputContract?.references??[];
  const outputs=links.length && !d.blocked ? data(await db.rpc("practice_outputs_for",{
    p_actor:actor,p_delivery:d.id,p_release:d.releaseId,p_snapshot:null,
  })) as OutputVersion[] : undefined;
  return {className:d.className,course:d.task.courseTitle,revision:d.revision,round:d.roundNumber,
    task:d.task.title,description:d.task.description?.slice(0,3000),criteria:d.task.acceptanceCriteria?.slice(0,20).map(text=>text.slice(0,500)),
    prerequisiteBlock:d.blocked??null,inputs:inputAvailability(links,outputs),
    receipt:receipt ? {submittedAt:receipt.created_at,status:receipt.withdrawn_at?"withdrawn":receipt.status,
      feedback:receipt.withdrawn_at?null:receipt.feedback?.slice(0,3000),path:receiptUrl(row.id,receipt.id)} : null};
}
