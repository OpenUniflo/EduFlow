import type {SupabaseClient} from "@supabase/supabase-js";
import {fetchAllNavigationRows as allRows,fetchNavigationRowsByChunks as chunks} from "./rowChunks.js";
import {needsOriginalForRetry,platformReceiptFacts,type CompletionRule,type PlatformPracticeEvidence} from "../../src/shared/learning/assignmentCompletion.js";
import {selectedPlatformEditions,type PlatformEdition} from "./platformEdition.js";
import {reviewText,validClassCriteria} from "../../src/shared/learning/reviewDecision.js";

type Row=Record<string,unknown>;
type Fact=PlatformPracticeEvidence & {course_id:string;assignment_id:string};
export type PracticeState=Row & {completion?:CompletionRule};

const terminal=new Set(["submitted","accepted","needs_revision","completed"]);
const identity=(row:Row)=>JSON.stringify([row.course_id,row.assignment_id]);

/** matched binds the returned attempt to these exact task terms. A missing
 * completion contract cannot be substituted with the return decision. */
async function confirmedReturns(client:SupabaseClient,server:SupabaseClient,actor:string,rows:Fact[],audience:Row[],edition?:PlatformEdition){
  const candidates=new Map(rows.filter(needsOriginalForRetry).map(row=>[identity(row),row]));
  const courses=[...new Set([...candidates.values()].map(row=>row.course_id))];
  const confirmed=new Set<string>();
  if(!courses.length)return confirmed;
  const editions=edition?new Map([[edition.course_id,edition]]):await selectedPlatformEditions(server,actor,courses);
  const published=new Map(audience.map(row=>[row.id,row.revision]));
  const live=await chunks(courses.filter(id=>!editions.has(id)),ids=>client.from("course_assignments")
    .select("course_id,id,title,acceptance_criteria,completion_criterion").in("course_id",ids)
    .order("course_id").order("id"),"Read returned practice requirements");
  function check(task:Row,revision:unknown,courseId:unknown){
    if(!task || task.course_id!==courseId || !reviewText(revision) || !reviewText(task.title) ||
       task.completion_criterion!=null || !validClassCriteria(task.acceptance_criteria))return;
    const key=identity({course_id:courseId,assignment_id:task.id});
    if(candidates.get(key)?.revision===revision)confirmed.add(key);
  }
  for(const original of editions.values()){
    const tasks=original.content.course_assignments;
    if(Array.isArray(tasks))for(const task of tasks)check(task,original.revision,original.course_id);
  }
  for(const task of live)check(task,published.get(task.course_id),task.course_id);
  return confirmed;
}

/** Begin with the learner's own RLS rows. A status change during a read
 * cannot qualify a different receipt. Personal work has its own original
 * terms, but the same effective result rules. An Action has a separate scope. */
export async function effectivePracticeStates(client:SupabaseClient,actor:string,rows:Row[],edition?:PlatformEdition):Promise<PracticeState[]>{
  const courses=rows.filter(row=>row.status==="started" || terminal.has(String(row.status))).map(row=>String(row.course_id));
  if(!courses.length)return rows;
  const audience=await chunks(courses,ids=>client.from("courses").select("id,revision,course_type,owner_user_id,class_scoped,lifecycle")
    .in("id",ids).order("id"),"Practice audience");
  const personal=new Map(audience.filter(c=>c.course_type==="personal" && c.owner_user_id===actor).map(c=>[c.id,c.revision]));
  const published=audience.filter(c=>(c.course_type==="standard" || personal.has(c.id)) &&
    !c.class_scoped && c.lifecycle==="published").map(c=>String(c.id));
  const facts=new Map<string,Fact>();
  let returns=new Set<string>();
  if(published.length){
    const {createServerSupabase}=await import("./supabase.js");
    const db=createServerSupabase();
    const ready=await chunks(published,ids=>db.rpc("learner_practice_facts",{p_actor:actor,p_courses:ids})
      .order("course_id").order("assignment_id"),"Practice receipt facts");
    for(const entry of ready)facts.set(identity(entry),entry as Fact);
    returns=await confirmedReturns(client,db,actor,[...facts.values()].filter(f=>!personal.has(f.course_id)),audience,edition);
  }
  return rows.map(row=>{
    const fact=facts.get(identity(row));
    const owned=personal.has(row.course_id);
    const current=fact && fact.state_updated_at===row.updated_at &&
      (!owned || fact.revision===personal.get(row.course_id));
    if((row.status==="started" && (!owned || current) && fact?.state_status==="unverified_start") ||
        (owned && current && fact.state_status==="reissued"))
      return {...row,status:"not_started",unverifiedStart:true,revision:fact.revision,started_at:null,
        submitted_at:null,accepted_at:null,progress:null,updated_at:null};
    if(row.status==="started" && owned)
      return current && fact.state_status==="started" ? {...row,revision:fact.revision}
        : {...row,status:"unverified",started_at:null,progress:null,updated_at:null,retryUnavailable:true};
    if(!terminal.has(String(row.status)))return row;
    const decision=current && fact.state_status===row.status &&
      (!edition || edition.course_id===row.course_id && edition.revision===fact.revision)
      ? platformReceiptFacts(fact,returns.has(identity(row)))
      : {status:"unverified",completion:{source:"unknown" as const},submitted_at:null,accepted_at:null};
    return {...row,...decision,...(decision.status==="unverified" || decision.completion.source==="unknown"?{progress:null}:{}),
      ...(owned && decision.status==="unverified"?{started_at:null,updated_at:null}:{}),
      retryUnavailable:(owned || row.status==="needs_revision") && decision.status==="unverified",revision:fact?.revision};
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
    revision:typeof row.revision==="string"?row.revision:undefined,
    startedAt:typeof row.started_at==="string"?row.started_at:undefined,
    submittedAt:typeof row.submitted_at==="string"?row.submitted_at:undefined,
    acceptedAt:typeof row.accepted_at==="string"?row.accepted_at:undefined,
    completion:row.completion,status:String(row.status),
  }]));
}
