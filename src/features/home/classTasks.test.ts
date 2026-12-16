import { expect, it } from "vitest";
import { groupStudentDeliveries } from "@/features/course/classroom/courseCatalog";
import type { StudentDelivery } from "@/features/course/classroom/model";
import { panelTasks } from "./classTasks";

function delivery(taskId: string, roundNumber = 1): StudentDelivery {
  return { id: taskId + roundNumber, taskId, roundNumber, classId: "class", className: "Class",
    courseId: "course", courseTitle: "Course", revision: 2, publishedAt: "2026-01-01",
    started: false, title: taskId, latest: null };
}

it("shows the current round and next required task without losing active electives", () => {
  const older = { ...delivery("a"), started: true };
  const active = { ...delivery("b"), started: true };
  const groups = groupStudentDeliveries([older, delivery("a",2), active, delivery("c"),delivery("d")]);
  const counts = [{classId:"class",courseId:"course",revision:2,chapterCount:1,knowledgeCount:2,learnedCount:0,
    tasks:[{id:"d",required:false},{id:"a",required:true},{id:"b",required:false},{id:"c",required:true}]}];
  expect(panelTasks([],groups,counts).map(row=>row.deliveryId)).toEqual(["b1","a2"]);
  expect(panelTasks([],groups,[{...counts[0],revision:1}]).map(row=>row.deliveryId)).toEqual(["b1"]);
});
