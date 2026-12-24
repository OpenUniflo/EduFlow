import { DEFAULT_PRACTICE_CRITERION } from "../../../shared/learning/assignmentCompletion.js";
import {courseFrontier} from "@/shared/learning/courseFrontier";
import { satisfiesReceipt } from "@/features/learning/state/pointProgress";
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
) {
  const byTask = courseTaskDeliveries(rows, course);
  const scoped = [...byTask.values()].flat();
  const selected = deliveriesForEdition(scoped, revision, grantedRevision);
  const { sequence, last } = orderedCoverage(map);
  const steps: PracticeStop[] = [];
  const waiting=new Set<string>();
  let submitted = 0;
  let accepted = 0;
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
      if (satisfiesReceipt(receipt?.status, !!receipt?.withdrawn_at, "submitted")) submitted++;
      if (satisfiesReceipt(receipt?.status, !!receipt?.withdrawn_at, "accepted")) accepted++;
      const done = satisfiesReceipt(receipt?.status, !!receipt?.withdrawn_at, task.completionCriterion??DEFAULT_PRACTICE_CRITERION);
      let chapter = chapters[chapters.length - 1];
      if (chapter?.id !== chapterId) {
        chapter = { id: chapterId, title: chapterTitle, items: [], completed: 0 };
        chapters.push(chapter);
      }
      if (done) chapter.completed++;
      const step: PracticeStop = {
        id: "assignment:" + task.id, taskId: task.id, deliveryId: row.id,
        nodeId: node.id, title: row.title || task.title,
        chapterId, chapterTitle, chapterNumber: chapters.length,
        kind: "practice", meta: task.mode==="instruction" ? "一般实践" : "实践任务", status: done ? "done" : "ready",
        stateLabel: studentTaskStatus(row),
      };
      chapter.items.push(step);
      if(!done && !receipt?.withdrawn_at && receipt?.status==="submitted")waiting.add(step.id);
      steps.push(step);
      byId.set(task.id, step);
    }
  }
  const current=courseFrontier(steps.map(step=>({id:step.id,complete:step.status==="done",
    wait:waiting.has(step.id)?"review" as const:undefined,step}))).current?.step;
  if (current) current.status = "current";
  const completed = chapters.reduce((count, chapter) => count + chapter.completed, 0);
  return { chapters, steps, current, completed, submitted, accepted, awaitingReview, byId, byTask, onMap, scoped };
}
