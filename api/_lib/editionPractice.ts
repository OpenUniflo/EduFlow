import type {SupabaseClient} from "@supabase/supabase-js";
import type {EditionPractice} from "../../src/features/course/authoring/editionPractice.js";
import {dataOrThrow} from "./query.js";

export async function authorPracticeSource(db:SupabaseClient,actor:string,course:string,revision:string) {
  const result=await db.rpc("course_practice_source",{
    p_actor:actor,p_course:course,p_revision:revision,
  }).maybeSingle();
  const source=dataOrThrow(result.data as EditionPractice|null,result.error,"Restore edition practice");
  return source && (source.unassigned || source.answers.length) ? source : undefined;
}
