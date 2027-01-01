import {classPracticeFacts,positionRule,practicePositions} from "./classPracticeFacts.js";
import {courseFrontier,type CourseWait} from "@/shared/learning/courseFrontier";
import { deliveriesForEdition } from "@/shared/learning/deliveryVersion";
import type { ClassCourseMap } from "./courseMap";
import { orderedCoverage, type CourseStop } from "./courseStops";
import type { StudentDelivery } from "./model";
import { courseTaskDeliveries, studentTaskStatus } from "./studentCourseTasks";

type PracticeStop = CourseStop & { taskId: string; deliveryId: string };
export type StudentPractice = ReturnType<typeof studentPractice>;

// A receipt counts for presentation only. It never grants knowledge or unlocks a dependency.
export function studentPractice(
  map: ClassCourseMap,
  course: Pick<StudentDelivery, "courseId" | "classId">,
  rows: StudentDelivery[],
  revision: number,
  grantedRevision = 0,
  source:Parameters<typeof studentTaskStatus>[1]="class",
) {
  const byTask = courseTaskDeliveries(rows, course);
  const scoped = [...byTask.values()].flat();
  const selected = deliveriesForEdition(scoped, revision, grantedRevision);
  const carried=new Set([...selected.values()].filter(row=>row.revision!==revision).map(row=>row.id));
  const { sequence, last } = orderedCoverage(map);
  const steps: PracticeStop[] = [];
  const waiting=new Map<string,CourseWait>();
  const positions=practicePositions(map);
  const receipts={submitted:0,accepted:0,total:0};
  let awaitingReview = false;
  const onMap = new Set(last.keys());
  const byId = new Map<string, PracticeStop>();
  const chapters: { id: string; title: string; items: PracticeStop[]; completed: number }[] = [];
  for (const { node, chapterId, chapterTitle } of sequence) {
    for (const task of node.tasks) {
      if (last.get(task.id) !== node.id) continue;
      last.delete(task.id);
      const row = selected.get(task.id);
      if (!row) continue;
      const receipt = row.latest;
      if (!receipt?.withdrawn_at && (receipt?.status === "submitted" || receipt?.status === "needs_revision")) {
        awaitingReview = true;
      }
      const completion=row.completion??(row.revision===revision ? positionRule(positions.get(task.id)) : undefined);
      const facts=classPracticeFacts({...row,completion},revision,undefined,source);
      // A retained task stays in the practice history under its original rule.
      // Only tasks actually issued at this edition count in its course summary.
      if(row.revision===revision){
        receipts.total++;
        if(facts.submitted)receipts.submitted++;
        if(facts.accepted)receipts.accepted++;
      }
      const done=facts.complete;
      let chapter = chapters[chapters.length - 1];
      if (chapter?.id !== chapterId) {
        chapter = { id: chapterId, title: chapterTitle, items: [], completed: 0 };
        chapters.push(chapter);
      }
      if (done) chapter.completed++;
      const step: PracticeStop = {
        id: "assignment:" + task.id, taskId: task.id, deliveryId: row.id,
        nodeId: node.id, title: row.choiceLabel || row.title || task.title,
        chapterId, chapterTitle, chapterNumber: chapters.length,
        kind: "practice", meta: task.mode==="instruction" ? "一般实践" : "实践任务", status: done ? "done" : "ready",
        stateLabel: studentTaskStatus({...row,completion:facts.rule},source),
      };
      chapter.items.push(step);
      if(!done && facts.submitted)waiting.set(step.id,facts.unverified?"unverified":"review");
      steps.push(step);
      if(carried.has(row.id))onMap.delete(task.id);
      else byId.set(task.id, step);
    }
  }
  const current=courseFrontier(steps.filter(step=>!carried.has(step.deliveryId)).map(step=>({id:step.id,complete:step.status==="done",
    wait:waiting.get(step.id),step}))).current?.step;
  if (current) current.status = "current";
  const completed = chapters.reduce((count, chapter) => count + chapter.completed, 0);
  // A task can be reissued under the same ID. Keep older rounds even when
  // the task is on this map, but never offer a later edition as history.
  const earlier = scoped.filter(row => {
    if (row.revision !== revision) return row.revision < revision;
    return !onMap.has(row.taskId) && (
      (!row.latest && byTask.get(row.taskId)?.[0]?.id === row.id) ||
      row.latest?.status === "needs_revision"
    );
  }).sort((a, b) => b.revision - a.revision);
  return { chapters, steps, current, completed, ...receipts, awaitingReview, byId, byTask, onMap, carried, scoped, earlier };
}
