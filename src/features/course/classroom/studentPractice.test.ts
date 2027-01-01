import { expect, it } from "vitest";
import type { ClassCourseMap } from "./courseMap";
import type { PracticeReceipt, StudentDelivery } from "./model";
import { studentPractice } from "./studentPractice";

const task = (id: string) => ({ id, title: id, required: id !== "b", completionCriterion:"submitted" as const });
const node = (id: string, ...ids: string[]) => ({
  id, title: id, materials: [], content: "", tasks: ids.map(task),
});
const map: ClassCourseMap = {
  title: "Sample",
  chapters: [
    { id: "empty", title: "Empty", nodes: [node("k0", "unassigned")] },
    { id: "first", title: "First", nodes: [node("k1", "a", "b", "shared")] },
    { id: "second", title: "Second", nodes: [node("k2", "shared", "shared")] },
  ],
};
const row = (taskId: string, fields: Partial<StudentDelivery> = {}): StudentDelivery => ({
  id: taskId, taskId, courseId: "course", classId: "class", title: taskId,
  courseTitle: "Sample", publishedAt: "2026-02-01", className: "Class",
  revision: 2, started: false, latest: null, ...fields,
});
const receipt = (status: PracticeReceipt["status"]): PracticeReceipt => ({
  id: "receipt", created_at: "2026-02-01", status, feedback: null,
  reviewed_at:status==="accepted"?"2026-02-02":null,
  metrics: { runs: 1, cases: 1, tokens: 0, missingReceipts: 0, calls: 0, medianMs: 10 },
});
it("uses one issued item per task in teaching order and the last covered chapter", () => {
  const plan = studentPractice(map, row("a"), [
    row("shared"), row("b", { latest: receipt("accepted") }), row("a"),
    row("unassigned", { classId: "elsewhere" }), row("unassigned", { courseId: "other" }),
    row("removed", { latest: receipt("accepted") }),
  ], 2);
  expect(plan.steps.map(s => s.id)).toEqual(["assignment:a", "assignment:b", "assignment:shared"]);
  expect(plan.chapters.map(c => [c.id, c.completed, c.items.length])).toEqual([["first",1,2],["second",0,1]]);
  expect(plan.completed).toBe(1);
  expect(plan.current?.taskId).toBe("a");
  expect(plan.byId.get("shared")?.chapterNumber).toBe(2);
  expect(plan.byTask.has("removed")).toBe(true);
  const split=structuredClone(map);
  split.chapters[1].nodes[0].tasks[2].completionCriterion="accepted";
  expect(studentPractice(split,row("shared"),[row("shared",{latest:receipt("submitted")})],2))
    .toMatchObject({submitted:1,accepted:0,completed:0});
});
it("tracks submissions, returns, resubmission, withdrawal and approval independently of learning", () => {
  const submitted = receipt("submitted");
  for (const [latest, started, completed, label] of [
    [null, false, 0, "待完成"], [null, true, 0, "进行中"],
    [submitted, true, 1, "待评价"], [receipt("needs_revision"), true, 0, "需修改"],
    [submitted, true, 1, "待评价"], [{ ...submitted, withdrawn_at: "2026-02-02" }, true, 0, "进行中"],
    [receipt("accepted"), true, 1, "已通过"],
  ] as const) {
    const d = row("a", { latest, started });
    const plan = studentPractice(map, d, [d], 2);
    expect(plan.completed).toBe(completed);
    expect(plan.awaitingReview).toBe(label === "待评价" || label === "需修改");
    expect(plan.steps[0].stateLabel).toBe(label);
    expect(plan.current?.taskId).toBe(completed ? undefined : "a");
  }
});
it("selects the latest round, preserves carried tasks, isolates earlier editions and handles empty courses", () => {
  const old = row("a", { id: "past", revision: 1, roundNumber: 1, publishedAt: "2026-01-01", latest: receipt("accepted") });
  const current = row("a", { id: "current", roundNumber: 2 });
  const carry = row("b", { revision: 1, completion:{source:"explicit",criterion:"submitted"}, publishedAt: "2026-01-01", latest: receipt("submitted") });
  const rows = [old, current, carry, row("shared")];
  const plan = studentPractice(map, current, rows, 2);
  expect(plan.completed).toBe(1);
  expect(plan.byId.get("a")?.deliveryId).toBe("current");
  expect(plan.byId.has("b")).toBe(false);
  expect(plan.carried.has(carry.id)).toBe(true);
  expect(plan.onMap.has("b")).toBe(false);
  expect(plan.earlier).toEqual([old, carry]);
  const removed = row("removed", {revision:1, latest:receipt("needs_revision")});
  const otherClass = row("other", {revision:1, classId:"other"});
  expect(studentPractice(map, old, rows, 1).earlier).toEqual([]);
  expect(studentPractice(map, old, [...rows, removed, otherClass, row("later")], 1).earlier).toEqual([removed]);
  expect(studentPractice(map,current,[{...carry,started:true,latest:null}],2).current).toBeUndefined();
  expect(plan).toMatchObject({submitted:0,accepted:0,total:2});
  expect(studentPractice(map,current,[{...carry,completion:{source:"explicit",criterion:"accepted"}}],2))
    .toMatchObject({completed:0,total:0});
  expect(studentPractice(map,old,rows,1)).toMatchObject({submitted:2,accepted:1,total:2});
  expect(studentPractice(map, old, rows, 1).completed).toBe(2);
  expect(studentPractice(map, current, [], 2).chapters).toEqual([]);
});

it("does not mark a submitted instruction complete before required approval",()=>{
  const issued=structuredClone(map);
  Object.assign(issued.chapters[1].nodes[0].tasks[0],{completionCriterion:"accepted",mode:"instruction"});
  const d=row("a",{latest:receipt("submitted")});
  const plan=studentPractice(issued,d,[d],2);
  expect(plan.completed).toBe(0);
  expect(plan.current).toBeUndefined();
  expect(plan.steps[0]).toMatchObject({taskId:"a",meta:"一般实践",stateLabel:"待评价"});
  expect(studentPractice(issued,d,[{...d,latest:receipt("accepted")}],2).completed).toBe(1);
  const unverified=studentPractice(issued,d,[{...d,latest:{...receipt("accepted"),reviewed_at:null}}],2);
  expect(unverified).toMatchObject({completed:0,submitted:1,accepted:0});
  expect(unverified.steps[0].stateLabel).toBe("评价依据待核对");
});

it("counts submitted and accepted separately across returns, retries and repeated positions",()=>{
  const plan=(latest:PracticeReceipt)=>studentPractice(map,row("a"),[
    row("a",{latest}),row("b",{latest:receipt("accepted")}),row("shared",{latest:receipt("submitted")}),
    row("unassigned",{classId:"another",latest:receipt("accepted")}),
  ],2);
  expect(plan(receipt("submitted"))).toMatchObject({submitted:3,accepted:1});
  expect(plan(receipt("needs_revision"))).toMatchObject({submitted:2,accepted:1});
  expect(plan({...receipt("accepted"),withdrawn_at:"2026-02-03"})).toMatchObject({submitted:2,accepted:1});
  expect(plan(receipt("accepted"))).toMatchObject({submitted:3,accepted:2});
});
