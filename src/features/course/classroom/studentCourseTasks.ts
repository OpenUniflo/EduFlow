import { roundOrder } from "@/shared/learning/deliveryVersion";
export { roundOrder } from "@/shared/learning/deliveryVersion";
import type { StudentDelivery } from "./model";

export function studentTaskStatus(delivery: StudentDelivery) {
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

export function deliveryKey(d: StudentDelivery) {
  return JSON.stringify([d.classId, d.courseId, d.taskId]);
}
export function currentTasks(rows: readonly StudentDelivery[]) {
  const groups = new Map<string, StudentDelivery>();
  for (const row of rows) {
    const key = deliveryKey(row),
      previous = groups.get(key);
    if (!previous || roundOrder(row, previous) < 0) groups.set(key, row);
  }
  return [...groups.values()];
}
export function roundLabel(d: StudentDelivery) {
  return "第 " + (d.roundNumber ?? 1) + " 轮 · 题面 v" + d.revision;
}
