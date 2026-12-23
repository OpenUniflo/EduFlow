import {createServerSupabase} from "./supabase.js";
import {allRows} from "./query.js";
import {planCPreview} from "./planCPreview.js";
import type {PlatformEdition} from "./platformEdition.js";
import {positionReadings} from "../../src/features/learning/state/pointProgress.js";

export async function readingResults(actor:string,course?:string) {
  const courses:Record<string,{revision:string;points:Record<string,string>}>=Object.create(null);
  if(!planCPreview())return courses;
  const rows=await allRows(createServerSupabase().rpc("platform_reading_results",{p_actor:actor,p_course:course??null})
    .order("course_id").order("point_id"),"Course reading confirmations");
  for(const row of rows){
    const entry=courses[String(row.course_id)]??={revision:String(row.revision),points:Object.create(null)};
    entry.points[String(row.point_id)]=String(row.completed_at);
  }
  return courses;
}

export async function editionReadings(actor:string,edition?:PlatformEdition) {
  if(!edition?.course_map?.chapters.some(c=>c.nodes.some(n=>n.readingRequired)))return;
  return positionReadings(edition.course_map,edition.revision,(await readingResults(actor,edition.course_id))[edition.course_id]);
}
