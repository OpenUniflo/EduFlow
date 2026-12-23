import {createServerSupabase} from "./supabase.js";
import {allRows} from "./query.js";
import {planCPreview} from "./planCPreview.js";
import type {PlatformEdition} from "./platformEdition.js";
import {positionReadings} from "../../src/features/learning/state/pointProgress.js";

export async function readingResults(actor:string,course?:string) {
  const courses:Record<string,{revision:string;grantedAt?:string;points:Record<string,string>}>=Object.create(null);
  if(!planCPreview())return courses;
  const server=createServerSupabase();
  const args={p_actor:actor,p_course:course??null};
  const [rows,grants]=await Promise.all([
    allRows(server.rpc("platform_reading_results",args).order("course_id").order("point_id"),"Course reading confirmations"),
    allRows(server.rpc("platform_grant_times",args).order("course_id"),"Course grant times"),
  ]);
  for(const row of grants)courses[String(row.course_id)]={revision:String(row.revision),points:Object.create(null),
    grantedAt:row.granted_at?String(row.granted_at):undefined};
  for(const row of rows){
    const entry=courses[String(row.course_id)]??={revision:String(row.revision),points:Object.create(null)};
    if(entry.revision!==row.revision)throw Error("Course grant changed during read");
    entry.points[String(row.point_id)]=String(row.completed_at);
  }
  return courses;
}

export async function editionReadings(actor:string,edition?:PlatformEdition) {
  if(!edition?.course_map?.chapters.some(c=>c.nodes.some(n=>n.readingRequired)))return;
  return positionReadings(edition.course_map,edition.revision,(await readingResults(actor,edition.course_id))[edition.course_id]);
}
