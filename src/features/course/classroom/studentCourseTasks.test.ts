import { describe, expect, it } from "vitest";
import type { StudentDelivery } from "./model";
import { courseTaskDeliveries, studentTaskStatus } from "./studentCourseTasks";

const assigned: StudentDelivery = {
  id:"current", courseId:"course-a", taskId:"task-a", classId:"class-a", title:"Task",
  courseTitle:"Course", publishedAt:"2026-01-02", className:"Class", revision:2, started:false, latest:null,
};
const returned: StudentDelivery = {
  ...assigned, id:"earlier", revision:1, started:true, publishedAt:"2026-01-01",
  latest:{id:"receipt", created_at:"2026-01-01", status:"needs_revision", feedback:"Review",
    metrics:{runs:1,cases:1,tokens:0,missingReceipts:0,calls:0,medianMs:10}},
};
describe("a task inside the student's assigned course",()=>{
  it("retains a returned earlier round without mixing another class or course",()=>{
    const rows=[assigned,{...assigned,id:"other",classId:"class-b"},returned,{...assigned,courseId:"course-b"}];
    expect(courseTaskDeliveries(rows,assigned).get(assigned.taskId)).toEqual([assigned,returned]);
    expect(studentTaskStatus(returned)).toBe("需修改");
  });
  it("keeps a sibling task assigned at a different revision available",()=>{
    const sibling={...assigned,id:"sibling",taskId:"task-b",revision:1,started:true};
    expect(courseTaskDeliveries([assigned,sibling],assigned).get("task-b")).toEqual([sibling]);
    expect(studentTaskStatus(sibling)).toBe("进行中");
  });
});
