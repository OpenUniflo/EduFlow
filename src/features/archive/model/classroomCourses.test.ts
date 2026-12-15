import { describe, expect, it } from "vitest";
import { groupStudentDeliveries } from "@/features/course/classroom/courseCatalog";
import type { StudentDelivery } from "@/features/course/classroom/model";
import { searchArchive, type ArchiveModel } from "./atlasModel";
import { classroomArchiveCourses } from "./classroomCourses";

const delivery = (id: string, classId: string, className: string): StudentDelivery => ({
  id,
  courseId: "course-a",
  taskId: `task-${id}`,
  classId,
  title: `任务 ${id}`,
  courseTitle: "数据素养",
  publishedAt: "2026-02-01T00:00:00.000Z",
  className,
  revision: 2,
  started: false,
  latest: null
});

function emptyModel(courses: ArchiveModel["courses"]): ArchiveModel {
  return {
    nodes: [],
    edges: [],
    nodeById: new Map(),
    mineNodeIds: new Set(),
    courses,
    stats: { totalNodes: 0, totalEdges: 0, mine: 0, learned: 0, learning: 0, practicing: 0, mastered: 0, weekDays: 0 },
    hasLearningHistory: false
  };
}

describe("class Courses on the map", () => {
  it("keeps the same Course from two classes distinct and searchable by class", () => {
    const classes = groupStudentDeliveries([
      delivery("one", "class-1", "一班"),
      delivery("two", "class-2", "二班")
    ]);
    const courses = classroomArchiveCourses(classes, [
      { classId: "class-1", courseId: "course-a", revision: 2, chapterCount: 2, knowledgeCount: 8, learnedCount: 4 },
      { classId: "class-2", courseId: "course-a", revision: 2, chapterCount: 2, knowledgeCount: 8, learnedCount: 2 }
    ]);
    expect(new Set(courses.map((course) => course.id))).toEqual(new Set(["class:class-1:course-a", "class:class-2:course-a"]));
    expect(courses.find((course) => course.classroom?.classId === "class-1")).toMatchObject({
      title: "数据素养",
      progress: 50,
      chapterCount: 2,
      assignmentCount: 1,
      classroom: { deliveryId: "one", className: "一班", revision: 2 }
    });
    const results = searchArchive(emptyModel(courses), "二班");
    expect(results?.courses.total).toBe(1);
    expect(results?.courses.items[0]?.course.classroom?.deliveryId).toBe("two");
  });
});
