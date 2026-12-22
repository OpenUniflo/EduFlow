import { describe, expect, it } from "vitest";
import { issuedCourseMap, readClassCourseCounts } from "./classCourseGraph";

const map = { title: "test", chapters: [{ id: "chapter", title: "", nodes: [{
  id: "point", title: "", content: "", materials: [],
  tasks: [{ id: "a", title: "new title", required: true }, { id: "b", title: "other class" }],
}] }] };
const old = { id: "one", taskId: "a", revision: 1, publishedAt: "2026-01-01", title: "issued" };
const next = { id: "two", taskId: "b", revision: 2, publishedAt: "2026-01-02", title: "second" };

describe("class edition response scope", () => {
  it("keeps shared reading content, strips tasks without a delivery and preserves the frozen snapshot", () => {
    const visible = issuedCourseMap(map, [old], 1);
    expect(visible.chapters[0].nodes[0].tasks).toEqual([{ id: "a", title: "issued", required: true }]);
    expect(issuedCourseMap(map, [], 1).chapters[0].nodes[0].tasks).toEqual([]);
    expect(map.chapters[0].nodes[0].tasks).toHaveLength(2);
  });

  it("uses the issued title without later requirements and never leaks future tasks into history", () => {
    const current = issuedCourseMap(map, [old, next], 2);
    expect(current.chapters[0].nodes[0].tasks[0]).toStrictEqual({ id: "a", title: "issued" });
    expect(issuedCourseMap(map, [old, next], 1).chapters[0].nodes[0].tasks).toHaveLength(1);
  });

  it("isolates task counts across classes using the very same course edition", async () => {
    const db = { from(table: string) {
      return { select() { return this; }, eq() { return this; }, in() {
        return { data: table === "class_course_editions" ? [{ revision: 1, course_map: map }] : [], error: null };
      }};
    }};
    const result = await readClassCourseCounts(db as unknown as Parameters<typeof readClassCourseCounts>[0], "user", [
      { ...old, courseId: "c", classId: "first" },
      { ...next, revision: 1, courseId: "c", classId: "second" },
    ]);
    expect(result.map(row => row.tasks?.map(task => task.id))).toEqual([["a"], ["b"]]);
  });
});

it("retains prior issued work in the latest reading-only edition without leaking new requirements", () => {
  expect(issuedCourseMap(map,[old],2,2).chapters[0].nodes[0].tasks).toStrictEqual([{id:"a",title:"issued"}]);
  expect(issuedCourseMap(map,[old],2,3).chapters[0].nodes[0].tasks).toEqual([]);
});
