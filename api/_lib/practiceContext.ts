import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { ApiError } from './http.js';
import { allRows, dataOrThrow } from './query.js';
import { fetchNavigationRowsByChunks as chunks } from './rowChunks.js';
import { createServerSupabase } from './supabase.js';
import { parseAssignmentResponse } from './assignmentEvaluator.js';
import { MAX_FILE_CHARACTERS, MAX_TOTAL_CHARACTERS } from './assistantAttachments.js';
import { projectedFeedback, reviewedAttemptStatus } from './assistantEvaluation.js';
import type { PracticeEvidenceContext } from '../../src/features/evidence/evidenceTypes.js';
import type { AssignmentResponse } from '../../src/shared/learning/assignmentAttempt.js';

type Row = Record<string, any>;
type Scope = {courseId?:string;assignmentId?:string;actionRunId?:string;attemptId?:string;resultId?:string};
const attemptFields='id,user_id,course_id,assignment_id,action_run_id,attempt_number,submitted_at,response,withdrawn_at';
const missing=()=>new ApiError(404,'practice_attempt_unavailable','找不到这份提交或已无查看权限。');
const incomplete=()=>new ApiError(409,'practice_context_incomplete','无法核实这份提交的原始任务、行动或评价。');
const brief=z.object({
  title:z.string().trim().min(1).max(500),description:z.string().max(16_000).optional(),
  requirements:z.array(z.string().max(2000)).max(100).optional(),expectedOutput:z.string().max(8_000).optional(),
  criteria:z.array(z.string().trim().min(1).max(2000)).min(1).max(100).optional(),
});
const mappings=z.array(z.tuple([z.string().min(1).max(500),z.string(),z.boolean()]));
const bounded=(value:unknown,max:number)=>typeof value==='string'?value.slice(0,max):'';
const tooLong=()=>new ApiError(422,'practice_files_too_large','提交内容较长，请选择需要讨论的片段。');

// Keep only submitted text and the learner's file references. A workflow
// submission may contain private bindings and nested scripts, never model input.
function shareableAnswer(body:Row):AssignmentResponse {
  if(body?.kind==='workflow')return {kind:'workflow'};
  const value=parseAssignmentResponse(body,true);
  if(!value || value.kind==='workflow')throw incomplete();
  if(value.kind==="answer" && value.linkedWork)return {kind:"answer",text:value.text};
  return value;
}

function actionContext(attempt:Row,run:Row|undefined,edges:Row[],coverage:string[]|undefined):
  Pick<PracticeEvidenceContext,'actionRun'|'action'|'edge'> {
  if(!attempt.action_run_id)return {actionRun:null,action:null,edge:null};
  const snapshot=run?.execution_snapshot;
  const template=snapshot?.action;
  const binding=snapshot?.binding;
  if(!run || run.id!==attempt.action_run_id || run.course_id!==attempt.course_id ||
    run.assignment_id!==attempt.assignment_id || run.user_id!==attempt.user_id ||
    !template || template.type!=='practice_task' || template.id!==run.action_id ||
    (template.node_id??null)!==(run.node_id??null) || (template.edge_id??null)!==(run.edge_id??null) ||
    !binding || binding.id!==run.binding_id || binding.action_id!==run.action_id ||
    binding.course_id!==attempt.course_id || binding.assignment_id!==attempt.assignment_id ||
    Boolean(run.node_id)===Boolean(run.edge_id) || !snapshot.targetId ||
    (coverage && !coverage.includes(snapshot.targetId)))throw incomplete();
  const {sourceId,targetId}=snapshot;
  let edge=null;
  if(run.node_id){
    if(targetId!==run.node_id || sourceId!=null)throw incomplete();
  }else{
    const relation=edges.find(row=>row.id===run.edge_id);
    if(!relation || !sourceId || relation.source_node_id!==sourceId || relation.target_node_id!==targetId)throw incomplete();
    edge={id:run.edge_id,source_node_id:sourceId,target_node_id:targetId,relation:relation.relation};
  }
  const action={id:template.id,type:template.type,title:bounded(template.title,500),description:bounded(template.description,4000),
    expected_evidence:bounded(template.expected_evidence,4000),node_id:run.node_id??null,edge_id:run.edge_id??null};
  return {action,edge,actionRun:{id:run.id,status:run.status,executionSnapshot:{action,sourceId,targetId}}};
}

async function originalsFor(userId:string, ids:string[]) {
  const server=createServerSupabase();
  const sources=await chunks(ids,batch=>server.rpc('owner_practice_context',{p_actor:userId,p_attempts:batch})
    .order('attempt_id'),'Original practice terms');
  return new Map(sources.map(source=>[source.attempt_id,source]));
}

export async function practiceReceiptScope(userId:string,course:string,task:string,receipt:string,
  scope:{revision?:unknown;run?:string}) {
  const row=(await originalsFor(userId,[receipt])).get(receipt);
  if (row?.course_id!==course || row.assignment_id!==task ||
      (row.action_run_id??null)!==(scope.run??null) || typeof row.revision!=="string" || !row.revision.trim() ||
      (scope.revision!==undefined && row.revision!==scope.revision)) return;
  return {revision:row.revision,personalCurrent:(row.brief as Row|null)?.current===true};
}

// An unqualified "current result" may only
// represent the owner's current question. Explicit history can read old work.
export async function personalReceiptMatches(userId:string,course:string,task:string,receipt:string) {
  const row=(await originalsFor(userId,[receipt])).get(receipt);
  return row?.course_id===course && row.assignment_id===task && (row.brief as Row|null)?.current===true;
}

function originalTask(original:Row,attempt:Row) {
  if(original.course_id!==attempt.course_id || original.assignment_id!==attempt.assignment_id ||
     (original.action_run_id??null)!==(attempt.action_run_id??null))throw incomplete();
  const task=JSON.stringify(original.brief??null).length<=MAX_TOTAL_CHARACTERS ? brief.safeParse(original.brief).data : undefined;
  const mapping=mappings.safeParse(original.coverage).data;
  const limitation=!task?.criteria || !task.requirements || task.description===undefined ||
    task.expectedOutput===undefined || !mapping ? '部分原题、评价标准或关联依据缺失，仅可核对已记录的内容。' : undefined;
  return {task,limitation,knowledgeIds:mapping && [...new Set(mapping.map(([point])=>point))]};
}

/** The history page already has the owner's receipt, files and feedback.
 * Give it only the original student-facing prompt, without any evaluator data. */
export async function ownerPracticeBrief(userId:string,attempt:Row) {
  if(attempt.withdrawn_at)return;
  const original=(await originalsFor(userId,[attempt.id])).get(attempt.id);
  if(!original)return;
  const {task,limitation}=originalTask(original,attempt);
  return {...task,...(limitation?{limitation}:{})};
}

/** RLS chooses the owned attempts and results. Ask the service for the
 * matching original terms last, so withdrawal and loss of course access win.
 * A file can be in several submissions; do not query each one separately. */
async function contexts(client:SupabaseClient,userId:string,attempts:Row[],selected?:{attemptId:string;resultId?:string}) {
  if(!attempts.length)return [];
  const ids=attempts.map(a=>a.id);
  const resultId=selected?.resultId;
  const [results,runs]=await Promise.all([
    chunks(ids,batch=>{
      const query=client.from('performance_results')
        .select('id,attempt_id,course_id,assignment_id,version,outcome,score,feedback,evaluator_kind,evaluated_at')
        .eq('user_id',userId).in('attempt_id',batch).order('attempt_id').order('version',{ascending:false});
      return resultId?query.eq('id',resultId):query;
    },'Practice results'),
    chunks(attempts.flatMap(a=>a.action_run_id?[a.action_run_id]:[]),batch=>client.from('edge_action_runs')
      .select('id,user_id,action_id,binding_id,edge_id,node_id,course_id,assignment_id,status,execution_snapshot')
      .eq('user_id',userId).in('id',batch).order('id'),'Practice executions'),
  ]);
  const edges=await chunks(runs.flatMap(r=>r.edge_id?[String(r.edge_id)]:[]),batch=>client.from('knowledge_edges')
    .select('id,source_node_id,target_node_id,relation').in('id',batch).order('id'),'Practice relations');
  const executions=new Map(runs.map(row=>[row.id,row]));
  const latest=new Map<string,Row>();
  for(const result of results)if((!resultId || result.id===resultId) && !latest.has(String(result.attempt_id)))
    latest.set(String(result.attempt_id),result);

  const status=selected ? await reviewedAttemptStatus(selected.attemptId,latest.get(selected.attemptId),
    resultId?{client,actor:userId,resultId}:undefined) : undefined;
  const originals=await originalsFor(userId,ids);
  return attempts.flatMap<PracticeEvidenceContext>(a=>{
    const original=originals.get(a.id);
    if(!original)return [];
    const result=latest.get(a.id);
    if(!result && resultId)throw missing();
    if(!result || result.course_id!==a.course_id || result.assignment_id!==a.assignment_id)throw incomplete();
    const {task,limitation,knowledgeIds}=originalTask(original,a);
    const action=actionContext(a,executions.get(a.action_run_id),edges,knowledgeIds);
    const {feedback,criteria}=projectedFeedback(result.feedback,result.outcome,selected?.attemptId===a.id?status:undefined);
    return [{
      courseId:a.course_id,revision:typeof original.revision==='string'?original.revision:undefined,
      ...(limitation?{limitation}:{}),
      assignment:{id:a.assignment_id,title:task?.title??'原题待核',scenario:task?.description??'',
        requirements:task?.requirements??[],expectedOutput:task?.expectedOutput??'',acceptanceCriteria:task?.criteria??[],
        experience:original.experience_type?{type:original.experience_type}:null},
      knowledgeIds:knowledgeIds??[],attempt:{id:a.id,number:a.attempt_number,submittedAt:a.submitted_at,response:shareableAnswer(a.response)},
      performanceResult:{id:result.id,version:result.version,outcome:result.outcome,score:result.score,
        evaluator_kind:result.evaluator_kind,evaluated_at:result.evaluated_at,feedback:{message:feedback,criteria}},
      ...action,
    }];
  });
}

/** A designated receipt may identify its own historical run. If the caller
 * also supplies a run, course or task, each must match this exact receipt. */
async function ownedAttempt(client: SupabaseClient,userId:string,attemptId:string,scope?:Scope) {
  if(scope?.attemptId && scope.attemptId!==attemptId)throw missing();
  const found=await client.from('learning_attempts').select(attemptFields)
    .eq('id',attemptId).eq('user_id',userId).is('withdrawn_at',null).maybeSingle();
  const attempt=dataOrThrow(found.data,found.error,'Practice attempt') as Row|null;
  if(!attempt || attempt.withdrawn_at || (scope?.courseId && attempt.course_id!==scope.courseId) ||
    (scope?.assignmentId && attempt.assignment_id!==scope.assignmentId) ||
    (scope?.actionRunId && attempt.action_run_id!==scope.actionRunId))throw missing();
  return attempt;
}

async function verifiedReceipt(client:SupabaseClient,userId:string,attempt:Row,resultId?:string) {
  const [item]=await contexts(client,userId,[attempt],{attemptId:attempt.id,resultId});
  if(!item)throw missing();
  return item;
}

export async function readPracticeContext(client:SupabaseClient,userId:string,attemptId:string,scope?:Scope) {
  return verifiedReceipt(client,userId,await ownedAttempt(client,userId,attemptId,scope),scope?.resultId);
}

/** The object tag selects this receipt only. It never attaches its files,
 * the learner's answer or a new version of the task to casual conversation. */
export async function practiceReceiptSummary(client:SupabaseClient,userId:string,
  selected:Scope) {
  const {courseId,assignmentId,attemptId}=selected;
  if(!courseId || !assignmentId || !attemptId || !z.uuid().safeParse(attemptId).success)throw missing();
  const receipt=await readPracticeContext(client,userId,attemptId,selected);
  const {attempt,assignment,revision,performanceResult:result,limitation}=receipt;
  return {courseId,assignmentId,revision,task:assignment.title,limitation,
    attempt:{id:attempt.id,number:attempt.number,submittedAt:attempt.submittedAt},
    evaluation:{outcome:result.outcome,evaluatedAt:result.evaluated_at,feedback:result.feedback}};
}

// Each selected file can be linked to several real submissions. Keep all
// verifiable links together or reject the oversized group before model use.
function boundedContexts(items:PracticeEvidenceContext[]) {
  if(JSON.stringify(items).length>MAX_TOTAL_CHARACTERS)throw tooLong();
  return items;
}

export async function practiceContextsForSource(client: SupabaseClient,userId:string,source:Row) {
  const provenance=source.provenance??{};
  if(!['assignment-response','practice-attachment','user-upload','user-supplement'].includes(provenance.kind))return [];
  if(provenance.kind==='assignment-response'){
    if(typeof provenance.attemptId!=='string' || source.id!==provenance.attemptId)
      throw new ApiError(409,'practice_context_mismatch','实践资料来源不一致。');
    const context=await readPracticeContext(client,userId,provenance.attemptId);
    if(provenance.courseId!==context.courseId || provenance.assignmentId!==context.assignment.id)
      throw new ApiError(409,'practice_context_mismatch','实践资料来源不一致。');
    return boundedContexts([context]);
  }
  const attempts=await allRows(client.from('learning_attempts').select(attemptFields).eq('user_id',userId)
    .is('withdrawn_at',null).contains('response',{attachmentSourceIds:[source.id]}).order('submitted_at').order('id'),'Practice file lineage');
  return boundedContexts(await contexts(client,userId,attempts));
}

export async function readPracticeReview(client:SupabaseClient,userId:string,attemptId:string,scope?:Scope) {
  const attempt=await ownedAttempt(client,userId,attemptId,scope);
  const answer=shareableAnswer(attempt.response);
  const ids=answer.attachmentSourceIds??[];
  const files=ids.length ? await client.from('user_evidence_sources').select('id,title,parsed_lines,parse_status,archived_at')
    .eq('user_id',userId).in('id',ids) : {data:[],error:null};
  const sources=dataOrThrow(files.data,files.error,'Review files');
  const context=await verifiedReceipt(client,userId,attempt,scope?.resultId);
  if(sources.length!==ids.length || sources.some(source=>source.archived_at || source.parse_status!=='ready'))
    throw new ApiError(409,'practice_file_unavailable','正式提交的原始文件暂不可读取。');
  const lines=z.array(z.object({line:z.number().int().positive(),text:z.string()}));
  let total=JSON.stringify(answer).length;
  if(total>MAX_TOTAL_CHARACTERS)throw tooLong();
  const attachments=sources.map(source=>{
    const content=lines.safeParse(source.parsed_lines).data;
    if(!content)throw new ApiError(409,'practice_file_unavailable','正式提交的原始文件暂不可读取。');
    const length=content.reduce((n,item)=>n+item.text.length+1,0);
    total+=length;
    if(length>MAX_FILE_CHARACTERS || total>MAX_TOTAL_CHARACTERS)throw tooLong();
    return {id:source.id,title:bounded(source.title,500),parsed_lines:content};
  });
  return {...context,attachments,authority:'Tutoring only. Never grade, change Result, confirm capability or adopt Route. Assistant output is not user Evidence.'};
}
