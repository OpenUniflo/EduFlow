import {definitionContext} from "../../src/features/course/classroom/labels.js";
import {matchesSource,inputStatus,type OutputReference} from "../../src/features/course/learningPoints/outputContract.js";
import {classPointLabel} from "../../src/features/course/classroom/courseRelease.js";
import { z } from "zod";
import { data, deliveryFor, missing, studentCatalog, type DB } from "./classStudent.js";
import { readClassCourseCounts } from "./classCourseGraph.js";
import { planCPreview } from "./planCPreview.js";
import { receiptUrl } from "../../src/features/course/classroom/receiptLinks.js";
import type { OutputVersion } from "../../src/features/course/learningPoints/outputSnapshot.js";

export const classSelection = z.object({
  classEntryId:z.union([z.uuid(),z.string().startsWith("access-").refine(id=>z.uuid().safeParse(id.slice(7)).success)]),
  classChapterId:z.string().min(1).max(240).optional(), classDeliveryId:z.uuid().optional(), classReceiptId:z.uuid().optional(), classPointId:z.string().min(1).max(240).optional(),
});
type Selection=z.infer<typeof classSelection>;

export function inputAvailability(links:OutputReference[], rows:OutputVersion[]|undefined,delivery?:string) {
  return inputStatus(links,rows && new Set(links.filter(link=>rows.some(row=>
    matchesSource(link,row,delivery))).map(link=>link.input)));
}

/** Re-resolve every identity on this turn. Only the selected receipt is eligible
 * for feedback. No artifact, private output value, starter or answer key leaves here. */
export async function readAssistantClasswork(db:DB,actor:string,input:Selection) {
  if(!planCPreview()) throw missing();
  const {classEntryId,classPointId,classChapterId,classDeliveryId,classReceiptId}=classSelection.parse(input);
  const {access,deliveries}=await studentCatalog(db,actor,false);
  const entry=[...access??[],...deliveries].find(r=>r.id===classEntryId);
  if(!entry || (classPointId && classDeliveryId))throw missing();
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
    const matches=classPointId ? count.sections?.filter(s=>s.id===classPointId && (!classChapterId || s.chapterId===classChapterId))??[] : [];
    if(matches.length>1)return {...course,chooseChapter:matches.map(m=>({chapterId:m.chapterId,chapter:m.chapter}))};
    const point=matches[0];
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
  return {...definitionContext(d.task),className:d.className,course:d.task.courseTitle,revision:d.revision,round:d.roundNumber,
    task:d.task.title,description:d.task.description?.slice(0,3000),criteria:d.task.acceptanceCriteria?.slice(0,20).map(text=>text.slice(0,500)),
    prerequisiteBlock:d.blocked??null,inputs:inputAvailability(links,outputs,d.id),
    receipt:receipt ? {submittedAt:receipt.created_at,status:receipt.withdrawn_at?"withdrawn":receipt.status,
      feedback:receipt.withdrawn_at?null:receipt.feedback?.slice(0,3000),path:receiptUrl(row.id,receipt.id)} : null};
}
