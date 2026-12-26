import {issuedPositions} from "../../src/features/course/classroom/coursePlacements.js";
import type {ClassCourseMap} from "../../src/features/course/classroom/courseMap.js";
import {fetchNavigationRowsByChunks} from "./rowChunks.js";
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

type PositionPin={chapter_id:string;position:number;node_revision_id:string;knowledge_node_revisions:{node_id:string}|{node_id:string}[]};
type OriginalEdition={course_map:ClassCourseMap;class_course_point_positions:PositionPin[]};

/** Before teaching order was frozen, a granted shared knowledge position
 * used the original learning requirement. A revision alone is insufficient.
 * Only a complete set of the old release's chapter pins can prove it. */
export function originalKnowledgeRequirements(edition:OriginalEdition) {
  const map=edition.course_map;
  if(!map || map.teaching || !Array.isArray(map.chapters))return;
  const points=new Map<string,"required"|"unknown">();
  const pins=new Map(edition.class_course_point_positions.map(pin=>[
    JSON.stringify([pin.chapter_id,pin.position]),pin]));
  const revisions=new Map<string,string>();
  const shared=new Set(map.chapters.flatMap(ch=>ch.nodes.filter(n=>n.revisionId).map(n=>n.id)));
  for(const chapter of map.chapters)for(const [index,node] of chapter.nodes.entries()){
    if(!shared.has(node.id) || node.readingRequired || node.requiredBaseMicro ||
      node.tasks.some(t=>t.practiceOnly) || node.tasks.length && node.tasks.every(t=>!t.required))continue;
    const pin=pins.get(JSON.stringify([chapter.id,index+1]));
    const previous=revisions.get(node.id);
    const confirmed=Array.isArray(map.relations) && map.teaching===undefined && map.courseMicro===undefined && !node.practiceLinks &&
      typeof node.revisionId==="string" && pin?.node_revision_id===node.revisionId &&
      !Array.isArray(pin.knowledge_node_revisions) && pin.knowledge_node_revisions?.node_id===node.id && (!previous || previous===node.revisionId);
    if(node.revisionId)revisions.set(node.id,node.revisionId);
    if(points.get(node.id)!=="unknown")points.set(node.id,confirmed?"required":"unknown");
  }
  if(points.size)return Object.fromEntries(points);
}

async function originalKnowledge(db:SupabaseClient,actor:string,ids:string[]){
  const rows=await fetchNavigationRowsByChunks(ids,batch=>db.from("class_course_access")
    .select("id,class_course_editions!inner(course_map,class_course_point_positions(chapter_id,position,node_revision_id,knowledge_node_revisions!inner(node_id)))")
    .eq("student_id",actor).in("id",batch).order("id"),"Verify original class requirements");
  return new Map(rows.map(row=>[String(row.id),originalKnowledgeRequirements(row.class_course_editions as OriginalEdition)]));
}

/** An old receipt alone cannot grant chapter access. Recheck the owner's
 * original grant including membership when reading the exact editions. */
export async function classGrantPositions(db:SupabaseClient,actor:string,ids:string[]){
  const rows=await fetchNavigationRowsByChunks([...new Set(ids)],batch=>db.from("class_course_access")
    .select("id,class_id,course_id,revision,class_course_editions!inner(course_map),teaching_class_members!inner(class_id)")
    .eq("student_id",actor).in("id",batch).order("id"),"Read original class locations");
  const indexed=new Map<string,ReturnType<typeof issuedPositions>>();
  return new Map(rows.flatMap(row=>{
    const map=(row.class_course_editions as {course_map?:ClassCourseMap})?.course_map;
    if(!Array.isArray(map?.chapters))return [];
    const scope=JSON.stringify([row.course_id,row.revision]);
    let index=indexed.get(scope);
    if(!index){index=issuedPositions(map);indexed.set(scope,index);}
    return [[String(row.id),{classId:String(row.class_id),courseId:String(row.course_id),revision:Number(row.revision),...index}] as const];
  }));
}

export async function courseAccessForStudent(db: SupabaseClient, actor: string): Promise<CourseAccess[]> {
  // The membership FK removes this grant on withdrawal. The snapshot title
  // belongs to the edition received by this student, never to a later draft.
  const rows = await allRows(db.from("class_course_access")
    .select("id,class_id,course_id,revision,granted_at,class_course_editions!inner(title:course_map->>title,ordered:course_map->teaching->lessons->0->>id),teaching_class_members!inner(teaching_classes!inner(name))")
    .eq("student_id", actor).order("id"), "Read issued courses");
  if (!rows.length) return [];
  const earlier=rows.filter(row=>(row.class_course_editions as {ordered?:string|null}).ordered===null);
  const originalIds=new Set(earlier.map(row=>String(row.id)));
  const [originals,readings,blocked,paths]=await Promise.all([
    originalKnowledge(db,actor,[...originalIds]),
    allRows(db.rpc("effective_class_readings",{p_student:actor})
    .order("class_id").order("course_id").order("revision").order("node_id"),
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
  // A missing row on the second, authorized read means the grant disappeared.
  return rows.filter(row=>!originalIds.has(String(row.id)) || originals.has(String(row.id))).map(row => ({
    ...(originals.get(String(row.id))?{knowledgeRequirements:originals.get(String(row.id))}:{}),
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
