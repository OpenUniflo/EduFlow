import { practiceOutcomeStatus } from "../../src/shared/learning/assignmentCompletion.js";
import type {SupabaseClient} from "@supabase/supabase-js";
import {reviewText,validWorkCriteria} from "../../src/shared/learning/reviewDecision.js";
import {receiptReview} from "../../src/shared/learning/practiceLifecycle.js";
import {projectedDelivery} from "../../src/features/course/practice/resultContract.js";
import {ApiError} from "./http.js";
import {allRows,dataOrThrow} from "./query.js";
import {reviewBasis} from "./reviewBasis.js";
import {fetchNavigationRowsByChunks as chunks} from "./rowChunks.js";
import {workflowProjection} from "./workflowV2Protocol.js";
import {invitedWorkflowReviews} from "./privateWorkflowReviews.js";

type Row=Record<string,unknown>;
type Terms={assignmentTitle:unknown;brief?:unknown;criteria:unknown;courseRevision?:unknown;
  available:boolean;termsChanged?:unknown};
const unavailable=()=>new ApiError(404,"review_attempt_not_found","找不到有权查阅的提交。");
const key=(r:Row)=>JSON.stringify([r.user_id,r.course_id,r.assignment_id,r.action_run_id??null]);
const metadata="id,user_id,course_id,assignment_id,action_run_id,attempt_number,submitted_at,withdrawn_at";
const summary="kind:response->>kind,runId:response->>runId,workflowId:response->workflowSnapshot->>workflowId,"+
  "name:response->workflowSnapshot->>name,revision:response->workflowSnapshot->revision,"+
  "definitionHash:response->workflowSnapshot->>definitionHash,delivery:response->workflowSnapshot->>delivery";

// Never send answers, attachment identities, complete definitions or outputs
// in the queue. Both current and historical content require a fresh detail read.
function workflowSummary(row:Row){
  const response=(row.response??row) as Row;
  if(response.kind!=="workflow")return;
  const snapshot=(response.workflowSnapshot??response) as Row;
  if(!snapshot.workflowId)return {kind:"workflow",runId:response.runId};
  const {workflowId,name,revision,definitionHash,delivery}=snapshot;
  return {kind:"workflow",...(delivery==="definition"?{}:{runId:response.runId}),
    workflowSnapshot:{...(workflowProjection({workflowId,name,revision,definitionHash}) as Row),
      ...(delivery==="definition" || projectedDelivery(delivery)?{delivery}:{})}};
}

function describe(attempt:Row,current:boolean,result:Row|undefined,terms:Terms,standards:unknown[],invited=false,
  recorded:(ReviewStandard & {location:unknown})[]=[]){
  const scope=invited?"invitation":attempt.action_run_id?"action":"platform";
  const outcomeStatus=practiceOutcomeStatus(result?.outcome);
  const status=outcomeStatus??"submitted";
  const {available,assignmentTitle,criteria,brief,...frozen}=terms;
  const title=reviewText(assignmentTitle)?assignmentTitle:undefined;
  const original=brief && typeof brief==="object" && !Array.isArray(brief)?brief as Row:undefined;
  const rubric=available && validWorkCriteria(criteria)?criteria:[];
  const review=receiptReview({scope,status,current,withdrawnAt:attempt.withdrawn_at,
    hasQuestion:!!title && (invited || !!original),
    criteria:rubric,termsChanged:!!terms.termsChanged,standardsAvailable:!!standards.length,
    resultAvailable:!!result?.id && !!outcomeStatus});
  return {...frozen,assignmentTitle:title,criteria:rubric,review,status,readOnlyReason:review.readOnlyReason,
    ...(original?{brief:{...original,
      description:typeof original.description==="string"?original.description:undefined,
      requirements:Array.isArray(original.requirements)?original.requirements.filter(reviewText):[],
      expectedOutput:typeof original.expectedOutput==="string"?original.expectedOutput:undefined}}:{}),
    attemptId:String(attempt.id),attemptNumber:Number(attempt.attempt_number),submittedAt:attempt.submitted_at,
    learnerUserId:attempt.user_id,courseId:attempt.course_id,assignmentId:attempt.assignment_id,
    ...(attempt.action_run_id?{actionRunId:attempt.action_run_id}:{}),
    resultId:result?.id,feedback:result?.feedback,evaluatedAt:result?.evaluated_at,
    acceptedAt:status==="accepted"?result?.evaluated_at:undefined,
    ...(!terms.termsChanged && recorded.length?{recordedProofs:recorded}:{}),
    standards:!terms.termsChanged && (review.canGrade || review.canSupplement)?standards:[]};
}

async function results(db:SupabaseClient,ids:string[]){
  const rows=await chunks(ids,part=>db.from("performance_results")
    .select("attempt_id,id,version,outcome,feedback,evaluated_at").in("attempt_id",part).order("id"),"Review results");
  const latest=new Map<string,Row>();
  for(const row of rows){
    const id=String(row.attempt_id);
    if(!latest.has(id) || Number(latest.get(id)?.version)<Number(row.version))latest.set(id,row);
  }
  return latest;
}

type ReviewStandard={id:unknown;version:unknown;title:unknown};
// Only outstanding standards can be added. A fresh authorized detail may
// also show previously recorded locations, which never belong in the queue.
async function proofAvailability(db:SupabaseClient,latest:Map<string,Row>,detail=false){
  const ids=[...latest.values()].flatMap(row=>row.id && (row.outcome==="passed" || row.outcome==="failed")?[String(row.id)]:[]);
  const rows=await chunks(ids,part=>db.from("work_standard_proofs")
    .select("result_id,criterion_id,criterion_version"+(detail?",evidence_location":""))
    .in("result_id",part).order("result_id").order("criterion_id").order("criterion_version"),"Recorded standards");
  const key=(result:unknown,id:unknown,version:unknown)=>JSON.stringify([result,id,version]);
  const existing=new Map(rows.map(r=>[key(r.result_id,r.criterion_id,r.criterion_version),r]));
  return (result:Row|undefined,standards:ReviewStandard[])=>{
    const available=[],recorded=[];
    for(const standard of standards){
      const observed=existing.get(key(result?.id,standard.id,standard.version));
      if(observed)recorded.push({...standard,location:observed.evidence_location});
      else available.push(standard);
    }
    return {available,recorded};
  };
}

async function standardsFor(db:SupabaseClient,courses:string[]){
  const coverage=await chunks(courses,ids=>db.from("assignment_coverages")
    .select("course_id,assignment_id,node_id").in("course_id",ids).order("id").order("course_id"),"Assessed knowledge");
  const standards=await chunks(coverage.map(r=>String(r.node_id)),ids=>db.from("mastery_criteria")
    .select("id,version,title,knowledge_id").eq("status","active").in("knowledge_id",ids).order("id").order("version"),"Available standards");
  return (attempt:Row)=>{
    const nodes=new Set(coverage.filter(c=>c.course_id===attempt.course_id && c.assignment_id===attempt.assignment_id).map(c=>c.node_id));
    return standards.filter(s=>nodes.has(s.knowledge_id)).map(({id,version,title})=>({id,version,title}));
  };
}

function invitation(r:Row,result?:Row){
  return describe({id:r.attempt_id,attempt_number:r.attempt_number,submitted_at:r.submitted_at,user_id:r.user_id,
    course_id:r.course_id,assignment_id:r.assignment_id,action_run_id:r.action_run_id},r.current_receipt===true,result,{
    assignmentTitle:r.assignment_title,criteria:r.criteria,available:true,
  },Array.isArray(r.standards)?r.standards:[],true);
}

/** The invitation grants exactly one frozen private submission while pending.
 * It never grants access to the private course or to its other attempts. */
async function invitedQueue(db:SupabaseClient,actor:string,course?:string){
  const invitations=await invitedWorkflowReviews(db,actor,course);
  const latest=await results(db,invitations.map(r=>String(r.attempt_id)));
  return invitations.flatMap(r=>{
    const result=latest.get(String(r.attempt_id));
    if(result?.outcome!=="pending")return [];
    return [{...invitation(r,result),courseTitle:"私有课 · 学习者邀请",learnerName:r.display_name||"学习者",response:workflowSummary(r)}];
  });
}

export async function reviewQueue(db:SupabaseClient,actor:string,options:{course?:string;owned:boolean;invited:boolean;onlyInvited:boolean}){
  const invited=options.invited || options.onlyInvited?await invitedQueue(db,actor,options.course):[];
  if(options.onlyInvited)return invited;
  const allowed=await allRows(db.rpc("practice_review_courses",{p_reviewer:actor}).order("course_id"),"Review scope");
  const grants=allowed.filter(r=>!options.course||r.course_id===options.course).map(r=>String(r.course_id));
  const courses=options.owned?(await chunks(grants,ids=>db.from("courses").select("id")
    .eq("author_user_id",actor).in("id",ids).order("id"),"Owned courses")).map(r=>String(r.id)):grants;
  if(!courses.length)return invited;
  const [rows,states,standards]=await Promise.all([
    chunks(courses,ids=>db.from("learning_attempts").select(metadata+","+summary).in("course_id",ids)
      .is("withdrawn_at",null).order("id"),"Receipt queue"),
    chunks(courses,ids=>db.from("user_assignment_states").select("user_id,course_id,assignment_id,status,submitted_at")
      .in("course_id",ids).order("user_id").order("course_id").order("assignment_id"),"Review state"),
    standardsFor(db,courses),
  ]);
  const attempts=rows.filter(a=>a.user_id!==actor);
  const ids=attempts.map(a=>String(a.id));
  const [frozen,latest,profiles]=await Promise.all([
    reviewBasis(db,actor,ids),results(db,ids),chunks(attempts.map(a=>String(a.user_id)),part=>db.from("profiles")
      .select("id,display_name").in("id",part).order("id"),"Learner names"),
  ]);
  const availability=await proofAvailability(db,latest);
  const names=new Map(profiles.map(p=>[p.id,p.display_name]));
  const assignments=new Map(states.map(s=>[key(s),s]));
  const groups=new Map<string,Row[]>();
  for(const row of attempts){
    const scope=key(row);
    if(!groups.has(scope))groups.set(scope,[]);
    groups.get(scope)!.push(row);
  }
  const queue=[...groups].flatMap(([scope,group])=>{
    const [item,...previous]=group.sort((a,b)=>Number(b.attempt_number)-Number(a.attempt_number));
    const basis=frozen.get(String(item.id));
    if(!basis)return [];
    const state=assignments.get(scope);
    const current=!!item.action_run_id || (!!state && state.submitted_at===item.submitted_at &&
      ["submitted","accepted","needs_revision"].includes(String(state.status)));
    const result=latest.get(String(item.id));
    const description=describe(item,current,result,basis,availability(result,standards(item)).available);
    const versions=previous.flatMap(old=>{
      const original=frozen.get(String(old.id));
      if(!original)return [];
      const prior=describe(old,false,latest.get(String(old.id)),original,[]);
      return [{attemptId:prior.attemptId,attemptNumber:prior.attemptNumber,submittedAt:prior.submittedAt,
        status:prior.status,review:prior.review,courseRevision:prior.courseRevision,assignmentTitle:prior.assignmentTitle}];
    });
    return [{...description,learnerName:names.get(item.user_id)||"学习者",response:workflowSummary(item),versions}];
  });
  return [...invited,...queue].sort((a,b)=>String(b.submittedAt).localeCompare(String(a.submittedAt)));
}

async function selectedReceipt(db:SupabaseClient,actor:string,id:string){
  const lookup=await db.from("learning_attempts").select(metadata).eq("id",id).maybeSingle();
  const attempt=dataOrThrow(lookup.data as Row|null,lookup.error,"Selected receipt");
  if(!attempt || attempt.user_id===actor)throw unavailable();
  return attempt;
}

/** A withdrawal can commit between the permission, status and evidence reads.
 * Only the same receipt, checked again after those reads, can supply its body. */
export async function resolveReview(db:SupabaseClient,actor:string,id:string){
  const original=await selectedReceipt(db,actor,id);
  const resolved=original.withdrawn_at?undefined:await resolveEntry(db,actor,id,original);
  const attempt=original.withdrawn_at?original:await selectedReceipt(db,actor,id);
  if(key(attempt)!==key(original) || attempt.submitted_at!==original.submitted_at)throw unavailable();
  if(attempt.withdrawn_at){
    const grant=await db.rpc("practice_review_courses",{p_reviewer:actor}).eq("course_id",attempt.course_id).maybeSingle();
    if(!dataOrThrow(grant.data,grant.error,"Withdrawn review scope"))throw unavailable();
    return {audit:{attemptId:id,submittedAt:attempt.submitted_at,withdrawnAt:attempt.withdrawn_at}};
  }
  if(!resolved)throw unavailable();
  return {entry:resolved};
}

/** A failed Action remains reviewable as history. Currentness is local to
 * one standalone task or one Action Run. */
async function resolveEntry(db:SupabaseClient,actor:string,id:string,attempt:Row){
  const basis=(await reviewBasis(db,actor,[id])).get(id);
  if(!basis){
    const permission=await db.from("pending_private_workflow_reviews").select("*").eq("attempt_id",id)
      .eq("reviewer_id",actor).maybeSingle();
    const granted=dataOrThrow(permission.data as Row|null,permission.error,"Private review permission");
    if(!granted || granted.user_id!==attempt.user_id || granted.course_id!==attempt.course_id || granted.assignment_id!==attempt.assignment_id)return;
    const result=(await results(db,[id])).get(id);
    if(result?.outcome!=="pending")return;
    return invitation(granted,result);
  }
  const course=String(attempt.course_id),assignment=String(attempt.assignment_id);
  let currentQuery=db.from("learning_attempts").select("id").eq("user_id",attempt.user_id)
    .eq("course_id",course).eq("assignment_id",assignment).is("withdrawn_at",null);
  currentQuery=attempt.action_run_id?currentQuery.eq("action_run_id",attempt.action_run_id):currentQuery.is("action_run_id",null);
  const [head,state,latest,standards]=await Promise.all([
    currentQuery.order("attempt_number",{ascending:false}).limit(1).maybeSingle(),
    attempt.action_run_id?undefined:db.from("user_assignment_states").select("status,submitted_at")
      .eq("user_id",attempt.user_id).eq("course_id",course).eq("assignment_id",assignment)
      .in("status",["submitted","accepted","needs_revision"]).maybeSingle(),
    results(db,[id]),standardsFor(db,[course]),
  ]);
  const current=dataOrThrow(head.data,head.error,"Current receipt")?.id===id &&
    (!state || dataOrThrow(state.data,state.error,"Current assignment")?.submitted_at===attempt.submitted_at);
  const result=latest.get(id);
  const {available,recorded}=(await proofAvailability(db,latest,true))(result,standards(attempt));
  return describe(attempt,current,result,basis,available,false,recorded);
}
