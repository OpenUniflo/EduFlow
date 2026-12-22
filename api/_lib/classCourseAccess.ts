import type { SupabaseClient } from "@supabase/supabase-js";
import type { CourseAccess } from "../../src/features/course/classroom/courseRelease.js";
import { allRows, dataOrThrow } from "./query.js";

const prefix = "access-";

export async function courseAccessForStudent(db: SupabaseClient, actor: string): Promise<CourseAccess[]> {
  // The membership FK removes this grant on withdrawal. The snapshot title
  // belongs to the edition received by this student, never to a later draft.
  const rows = await allRows(db.from("class_course_access")
    .select("id,class_id,course_id,revision,granted_at,class_course_editions!inner(title:course_map->>title),teaching_class_members!inner(teaching_classes!inner(name))")
    .eq("student_id", actor).order("id"), "Read issued courses");
  return rows.map(row => ({
    id: prefix + String(row.id), classId: String(row.class_id), courseId: String(row.course_id),
    revision: Number(row.revision), publishedAt: String(row.granted_at),
    courseTitle: (row.class_course_editions as { title: string }).title,
    className: (row.teaching_class_members as { teaching_classes: { name: string } }).teaching_classes.name,
  }));
}

export async function readCourseAccess(db: SupabaseClient, actor: string, id: string) {
  const result = await db.from("class_course_access").select("class_id,course_id,draft_revision:revision")
    .eq("student_id", actor).eq("id", id).maybeSingle();
  return dataOrThrow(result.data, result.error, "Read course access");
}
