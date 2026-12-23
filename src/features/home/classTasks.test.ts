import { expect, it } from "vitest";
import { groupStudentDeliveries } from "@/features/course/classroom/courseCatalog";
import type { StudentDelivery } from "@/features/course/classroom/model";
import { currentDeliveries } from "@/shared/learning/deliveryVersion";

function delivery(taskId: string, roundNumber = 1): StudentDelivery {
  return { id: taskId + roundNumber, taskId, roundNumber, classId: "class", className: "Class",
    courseId: "course", courseTitle: "Course", revision: 2, publishedAt: "2026-01-01",
    started: false, title: taskId, latest: null };
}

it("shows the current round and next required task without losing active electives", () => {
  const older = { ...delivery("a"), started: true };
  const active = { ...delivery("b"), started: true };
  const groups = groupStudentDeliveries([older, delivery("a",2), active, delivery("c"),delivery("d")]);
  const current=currentDeliveries(groups[0].deliveries);
  expect(current.map(task=>task.id).sort()).toEqual(["a2","b1","c1","d1"]);
  expect(current.find(task=>task.id==="b1")?.started).toBe(true);
});
