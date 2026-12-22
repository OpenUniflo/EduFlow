import type { SupabaseClient } from "@supabase/supabase-js";
import type { CourseAccess, IssuedMicro } from "../../src/features/course/classroom/courseRelease.js";
import { allRows, dataOrThrow } from "./query.js";

const prefix = "access-";

export function issuedMicroVersion(row:Record<string,unknown>) {
  return {
    ...(row.source_course_id ? {sourceCourseId:String(row.source_course_id)} : {}),
    id:String(row.path_id),pointId:String(row.node_id),revision:Number(row.path_revision),
    title:String(row.title),required:row.required===true,available:row.available===true
  };
}

export async function courseAccessForStudent(db: SupabaseClient, actor: string): Promise<CourseAccess[]> {
  // The membership FK removes this grant on withdrawal. The snapshot title
  // belongs to the edition received by this student, never to a later draft.
  const rows = await allRows(db.from("class_course_access")
    .select("id,class_id,course_id,revision,granted_at,class_course_editions!inner(title:course_map->>title),teaching_class_members!inner(teaching_classes!inner(name))")
    .eq("student_id", actor).order("id"), "Read issued courses");
  if (!rows.length) return [];
  const [readings,blocked,paths]=await Promise.all([
    allRows(db.from("class_point_readings")
    .select("class_id,course_id,revision,node_id,completed_at")
    .eq("student_id",actor).order("class_id").order("course_id").order("revision").order("node_id"),
    "Read class reading acknowledgements"),
    allRows(db.rpc("class_external_blocks",{p_student:actor})
    .order("access_id").order("node_id"),"Read external prerequisites"),
    allRows(db.rpc("class_issued_micro_progress",{p_student:actor})
    .order("access_id").order("node_id").order("path_id"),"Read issued Micro progress"),
  ]);
  const external=new Map<string,string[]>();
  for(const row of blocked) {
    const id=String(row.access_id);
    const group=external.get(id)??[];
    group.push(String(row.node_id));
    external.set(id,group);
  }
  const byGrant=new Map<string,IssuedMicro[]>();
  for(const row of paths) {
    const key=String(row.access_id);
    const group=byGrant.get(key)??[];
    group.push({...issuedMicroVersion(row),started:row.started===true,
      ...(row.completed_at ? {completedAt:Date.parse(String(row.completed_at))} : {})});
    byGrant.set(key,group);
  }
  const completed = new Map<string,Map<string,number>>();
  for(const item of readings) {
    const scope=JSON.stringify([item.class_id,item.course_id,item.revision]);
    const group=completed.get(scope)??new Map<string,number>();
    group.set(String(item.node_id),Date.parse(String(item.completed_at)));
    completed.set(scope,group);
  }
  return rows.map(row => ({
    externalBlocks:external.get(String(row.id))??[],
    micro:byGrant.get(String(row.id))??[],
    readings:Object.fromEntries(completed.get(JSON.stringify([row.class_id,row.course_id,row.revision]))??[]),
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
