import type { ClassCourseMap } from "./courseMap";
import type { StudentDelivery } from "./model";

/** A course grant has no assignment ID, work or receipt. */
export type CourseAccess = Pick<StudentDelivery,
  "id" | "courseId" | "classId" | "courseTitle" | "className" | "revision" | "publishedAt">;

export function hasReading(map: ClassCourseMap) {
  return map.chapters.some(chapter => chapter.nodes.some(point =>
    point.content.trim().length > 0 || point.materials.some(material => material.content.trim().length > 0)));
}
