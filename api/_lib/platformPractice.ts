import type {SupabaseClient} from "@supabase/supabase-js";
import {fetchAllNavigationRows as allRows,fetchNavigationRowsByChunks as chunks} from "./rowChunks.js";
import {platformReceiptFacts,type CompletionRule,type PlatformPracticeEvidence} from "../../src/shared/learning/assignmentCompletion.js";
import type {PlatformEdition} from "./platformEdition.js";

type Row=Record<string,unknown>;
type Fact=PlatformPracticeEvidence & {course_id:string;assignment_id:string};
export type PracticeState=Row & {completion?:CompletionRule};

const terminal=new Set(["submitted","accepted","needs_revision","completed"]);
const identity=(row:Row)=>JSON.stringify([row.course_id,row.assignment_id]);

/** Begin with the learner's own RLS rows. A status change during a read
 * cannot qualify a different receipt. Personal and Action work have their
 * own evaluator and are not interpreted as a platform course edition. */
export async function effectivePracticeStates(client:SupabaseClient,actor:string,rows:Row[],edition?:PlatformEdition):Promise<PracticeState[]>{
  const courses=rows.filter(row=>terminal.has(String(row.status))).map(row=>String(row.course_id));
  if(!courses.length)return rows;
  const audience=await chunks(courses,ids=>client.from("courses").select("id,course_type,owner_user_id,class_scoped,lifecycle")
    .in("id",ids).order("id"),"Practice audience");
  const personal=new Set(audience.filter(c=>c.course_type==="personal" && c.owner_user_id===actor).map(c=>c.id));
  const published=audience.filter(c=>c.course_type==="standard" && !c.class_scoped && c.lifecycle==="published").map(c=>String(c.id));
  const facts=new Map<string,Fact>();
  if(published.length){
    const {createServerSupabase}=await import("./supabase.js");
    const db=createServerSupabase();
    const ready=await chunks(published,ids=>db.rpc("learner_practice_facts",{p_actor:actor,p_courses:ids})
      .order("course_id").order("assignment_id"),"Practice receipt facts");
    for(const entry of ready)facts.set(identity(entry),entry as Fact);
  }
  return rows.map(row=>{
    if(!terminal.has(String(row.status)) || personal.has(row.course_id))return row;
    const fact=facts.get(identity(row));
    const decision=fact && fact.state_status===row.status && fact.state_updated_at===row.updated_at &&
      (!edition || edition.course_id===row.course_id && edition.revision===fact.revision)
      ? platformReceiptFacts(fact)
      : {status:"unverified",completion:{source:"unknown" as const},submitted_at:null,accepted_at:null};
    return {...row,...decision,...(decision.status==="unverified"?{progress:null}:{}),revision:fact?.revision};
  });
}

export async function practiceStates(client:SupabaseClient,actor:string,course:string,edition?:PlatformEdition){
  const rows=await allRows(client.from("user_assignment_states")
    .select("course_id,assignment_id,status,started_at,updated_at,submitted_at,accepted_at")
    .eq("course_id",course).eq("user_id",actor).order("assignment_id"),"Read practice states");
  return effectivePracticeStates(client,actor,rows,edition);
}

export function practiceFactsById(rows:PracticeState[]){
  return Object.fromEntries(rows.map(row=>[String(row.assignment_id),{
    submittedAt:typeof row.submitted_at==="string"?row.submitted_at:undefined,
    acceptedAt:typeof row.accepted_at==="string"?row.accepted_at:undefined,
    completion:row.completion,status:String(row.status),
  }]));
}
