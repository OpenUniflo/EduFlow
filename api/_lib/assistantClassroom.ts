import {courseStatusLabel} from "../../src/shared/learning/courseFrontier.js";
import {classNextLinks} from "../../src/features/course/classroom/classNextPractice.js";
import {directoryPointPath,matchesLocation} from "../../src/shared/learning/courseLocations.js";
import {definitionContext} from "../../src/features/course/classroom/labels.js";
import {practiceActionNote} from "../../src/features/course/learningPoints/outputContract.js";
import {deliveryActions} from "../../src/shared/learning/practiceLifecycle.js";
import { readInputAvailability } from "./practiceInputAvailability.js";
import {classPointLabel} from "../../src/features/course/classroom/courseRelease.js";
import { z } from "zod";
import { data, deliveryFor, missing, studentCatalog, type DB } from "./classStudent.js";
import { readClassCourseCounts } from "./classCourseGraph.js";
import { planCPreview } from "./planCPreview.js";
import { receiptUrl } from "../../src/features/course/classroom/receiptLinks.js";

export const classSelection = z.object({
  classEntryId:z.union([z.uuid(),z.string().startsWith("access-").refine(id=>z.uuid().safeParse(id.slice(7)).success)]),
  classLessonId:z.string().min(1).max(240).optional(),classPositionId:z.string().min(1).max(240).optional(),
  classChapterId:z.string().min(1).max(240).optional(), classDeliveryId:z.uuid().optional(), classReceiptId:z.uuid().optional(), classPointId:z.string().min(1).max(240).optional(),
});
type Selection=z.infer<typeof classSelection>;

/** Re-resolve every identity on this turn. Only the selected receipt is eligible
 * for feedback. No artifact, private output value, starter or answer key leaves here. */
export async function readAssistantClasswork(db:DB,actor:string,input:Selection) {
  if(!planCPreview()) throw missing();
  const {classEntryId,classPointId,classChapterId,classLessonId,classPositionId,classDeliveryId,classReceiptId}=classSelection.parse(input);
  const {access,deliveries}=await studentCatalog(db,actor,false);
  const entry=[...access??[],...deliveries].find(r=>r.id===classEntryId);
  if(!entry || (classDeliveryId && (classPointId || classChapterId)) || (!classPointId && (classLessonId || classPositionId)))throw missing();
  const same=(r:{courseId:string;classId:string})=>entry.courseId===r.courseId && entry.classId===r.classId;
  const course={className:entry.className,course:entry.courseTitle,revision:entry.revision};
  if(!classDeliveryId){
    if(classReceiptId)throw missing();
    const grant=access?.find(r=>same(r)&&r.revision===entry.revision);
    if(!grant) {
      if(classPointId || classChapterId)throw missing();
      return course;
    }
    const [count]=await readClassCourseCounts(db,actor,deliveries.filter(r=>same(r)&&r.revision<=grant.revision),[grant]);
    if(!count || count.revision!==entry.revision || classChapterId && !count.sections?.some(s=>s.chapterId===classChapterId))throw missing();
    const place={chapterId:classChapterId,lessonId:classLessonId,positionId:classPositionId};
    const matches=classPointId ? count.sections?.filter(s=>s.id===classPointId && matchesLocation(s,place))??[] : [];
    if(matches.length>1)return {...course,chooseChapter:matches.map(({chapterId,chapter,lessonId,lesson,positionId})=>
      ({chapterId,chapter,lessonId,lesson,positionId}))};
    const point=matches[0];
    if(classPointId && !point)throw missing();
    const positions=count.sections?.filter(item=>item.id===count.points?.nextPointId)??[];
    const inChapter=positions.filter(item=>item.chapterId===classChapterId);
    const candidates=inChapter.length?inChapter:positions;
    const next=point && point.id===count.points?.nextPointId?point:candidates.length===1?candidates[0]:undefined;
    const nextPoint=next?{title:next.title,chapter:next.chapter,lesson:next.lesson,
      path:directoryPointPath("/classwork/"+encodeURIComponent(classEntryId)+"/course",next.id,next,String(grant.revision))}:candidates.length?
      {title:candidates[0].title,chooseChapter:candidates.map(({chapter,chapterId,lesson,lessonId,positionId})=>
        ({chapter,chapterId,lesson,lessonId,positionId}))}:undefined;
    const historical=access?.some(g=>same(g) && g.revision>grant.revision);
    const recommendation=!historical?count.points?.nextPractice:undefined;
    const links=recommendation?classNextLinks(recommendation,point?.id===recommendation.pointId ? place :
      classChapterId ? {chapterId:classChapterId} : undefined):[];
    const nextTask=recommendation && links.length?{
      title:recommendation.title,action:recommendation.action,round:recommendation.roundNumber,
      ...(links.length===1?{path:links[0].path,position:links[0].label}:
        {chooseChapter:links.map(link=>({position:link.label,path:link.path}))}),
    }:undefined;
    return {...course,nextPoint:historical?undefined:nextPoint,...(nextTask?{nextTask}:{}),
      ...(count.points?.courseStatus?{courseStatus:courseStatusLabel(count.points.courseStatus)}:{}),requiredPoints:count.knowledgeCount,learned:count.learnedCount,
      ...(point?{point:{title:point.title,chapter:point.chapter,lesson:point.lesson,completed:count.points?.learned.includes(point.id),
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
  const inputs=await readInputAvailability(db,actor,d.task,!d.blocked,d);
  return {...definitionContext(d.task),className:d.className,course:d.task.courseTitle,revision:d.revision,round:d.roundNumber,
    task:d.task.title,description:d.task.description?.slice(0,3000),criteria:d.task.acceptanceCriteria?.slice(0,20).map(text=>text.slice(0,500)),
    prerequisiteBlock:d.blocked??null,actionNote:practiceActionNote(deliveryActions(d),d.task),inputs,
    receipt:receipt ? {submittedAt:receipt.created_at,status:receipt.withdrawn_at?"withdrawn":receipt.status,
      feedback:receipt.withdrawn_at?null:receipt.feedback?.slice(0,3000),path:receiptUrl(row.id,receipt.id)} : null};
}
