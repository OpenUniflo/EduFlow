export { currentDeliveries as currentTasks, issuedTaskKey as deliveryKey } from "../../../shared/learning/deliveryVersion.js";
export { roundOrder } from "../../../shared/learning/deliveryVersion.js";
import {classPracticeFacts,type ReceiptSource} from "./classPracticeFacts.js";
import type { StudentDelivery } from "./model";

export function studentTaskStatus(delivery: StudentDelivery,source:ReceiptSource="class") {
  const facts=classPracticeFacts(delivery,delivery.revision,undefined,source);
  if(facts.missingReview)return "评价依据待核对";
  if(delivery.completion && facts.unverified && facts.status!=="needs_revision")return "完成条件待核对";
  switch (delivery.latest?.withdrawn_at ? undefined : delivery.latest?.status) {
    case "accepted":
      return "已通过";
    case "needs_revision":
      return "需修改";
    case "submitted":
      return "待评价";
    default:
      return delivery.started ? "进行中" : "待完成";
  }
}

// The server returns the student's deliveries newest publication first, including
// the original edition for a learner who already started before a teacher update.
export function courseTaskDeliveries(
  rows: StudentDelivery[],
  course: Pick<StudentDelivery, "courseId" | "classId">,
) {
  const byTask = new Map<string, StudentDelivery[]>();
  for (const row of rows) {
    if (row.classId !== course.classId || row.courseId !== course.courseId)
      continue;
    const group = byTask.get(row.taskId);
    if (group) group.push(row);
    else byTask.set(row.taskId, [row]);
  }
  return byTask;
}

export function roundLabel(d: StudentDelivery) {
  return "第 " + (d.roundNumber ?? 1) + " 轮 · 题面 v" + d.revision;
}
