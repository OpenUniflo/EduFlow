import { expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { practiceContextsForSource, readPracticeContext, readPracticeReview } from './practiceContext';
type Row=Record<string,any>;
let receiptReader:SupabaseClient;
vi.mock('./supabase.js',()=>({createServerSupabase:()=>receiptReader}));
const fileId='00000000-0000-4000-8000-000000000001';
const binding={id:'binding',course_id:'course',assignment_id:'task',action_id:'action',resources:[{reference:'private binding'}]};
const action={id:'action',edge_id:'edge',title:'Act',type:'practice_task'};
const original={attempt_id:'attempt',course_id:'course',assignment_id:'task',action_run_id:'run',revision:'v1',
  brief:{title:'Calculate',description:'real scenario',requirements:['calculate'],expectedOutput:'table',criteria:['correct balance']},
  coverage:[['target','assess',true]],experience_type:'answer'};
const rows:Record<string,Row[]>={
 learning_attempts:[{id:'attempt',user_id:'owner',course_id:'course',assignment_id:'task',action_run_id:'run',attempt_number:2,submitted_at:'date',response:{kind:'answer',text:'actual user work',attachmentSourceIds:[fileId],practiceInputs:{answer:'private source'}}}],
 course_assignments:[{id:'task',course_id:'course',title:'Calculate',description:'real scenario',requirements:['calculate'],expected_output:'table',acceptance_criteria:['correct balance'],experience:{type:'answer'}}],
 performance_results:[{id:'result',course_id:'course',assignment_id:'task',attempt_id:'attempt',user_id:'owner',version:2,outcome:'failed',feedback:{message:'incorrect balance'}}],
 edge_action_runs:[{id:'run',user_id:'owner',course_id:'course',assignment_id:'task',action_id:'action',edge_id:'edge',status:'completed',binding_id:binding.id,execution_snapshot:{action,binding,sourceId:'source',targetId:'target'}}],
 knowledge_edge_actions:[{id:'action',edge_id:'edge',title:'Act',type:'practice_task'}],knowledge_edges:[{id:'edge',source_node_id:'source',target_node_id:'target',relation:'enables'}],assignment_coverages:[{course_id:'course',assignment_id:'task',node_id:'target'}],
 user_evidence_sources:[{id:fileId,user_id:'owner',title:'actual.csv',parsed_lines:[{line:1,text:'actual private bytes'}],parse_status:'ready',archived_at:null}],
};
function client(tables=rows){
 receiptReader={rpc(name:string,args:Row){
  expect(name).toBe('owner_practice_context');
  expect(args).toEqual({p_actor:'owner',p_attempts:['attempt']});
  return {order(){return this;},range(){return Promise.resolve({data:tables.originals??[original],error:null});}};
 }} as unknown as SupabaseClient;
 return {from(table:string){let selected=[...(tables[table]??[])];const q={select(){return q;},eq(key:string,value:unknown){selected=selected.filter(row=>row[key]===value);return q;},is(key:string,value:unknown){selected=selected.filter(row=>value===null?row[key]==null:row[key]===value);return q;},in(key:string,value:unknown[]){selected=selected.filter(row=>value.includes(row[key]));return q;},contains(key:string,value:Row){selected=selected.filter(row=>Object.entries(value).every(([field,ids])=>ids.every((id:string)=>row[key][field]?.includes(id))));return q;},order(){return q;},limit(){return q;},range(start:number,end:number){return Promise.resolve({data:selected.slice(start,end+1),error:null});},maybeSingle(){return Promise.resolve({data:selected[0]??null,error:null});},then(resolve:(v:unknown)=>unknown){return Promise.resolve({data:selected,error:null}).then(resolve);}};return q;}} as unknown as SupabaseClient;}
it('dynamically resolves task, criteria, original response, latest outcome/feedback and real Action/Edge without writes',async()=>{
 const before=JSON.stringify(rows);const context=await readPracticeContext(client(),'owner','attempt');
 expect(context).toMatchObject({assignment:{scenario:'real scenario',expectedOutput:'table',acceptanceCriteria:['correct balance']},attempt:{id:'attempt',number:2,response:{text:'actual user work'}},performanceResult:{id:'result',outcome:'failed',feedback:{message:'incorrect balance'}},actionRun:{id:'run',status:'completed'},action:{id:'action'},edge:{id:'edge',source_node_id:'source',target_node_id:'target'}});
 expect(JSON.stringify(rows)).toBe(before);
 expect(JSON.stringify(context)).not.toMatch(/private binding|private source/);
 const first={...rows.performance_results[0],id:'first',version:1,outcome:'pending',
  feedback:{code:'ai_evaluation_pending',message:'等待评估'}};
 const earlier=await readPracticeContext(client({...rows,performance_results:[...rows.performance_results,first]}),
  'owner','attempt',{resultId:'first'});
 expect(earlier.performanceResult).toMatchObject({id:'first',outcome:'pending',feedback:{message:expect.stringContaining('已有后续评价')}});
 expect(JSON.stringify(earlier)).not.toMatch(/incorrect balance|等待评估/);
 const changed=await readPracticeContext(client({...rows,course_assignments:[{...rows.course_assignments[0],title:'New title'}],
  knowledge_edge_actions:[],assignment_coverages:[]}), 'owner','attempt');
 expect(changed.assignment).toEqual(context.assignment);
 expect(changed.action?.title).toBe('Act');
 const unknown=await readPracticeContext(client({...rows,originals:[{...original,brief:null,coverage:null}]}),'owner','attempt');
 expect(unknown.limitation).toBeTruthy();
 expect(unknown.assignment.acceptanceCriteria).toEqual([]);
 expect(unknown.assignment.title).not.toBe('Calculate');
 const prior=await readPracticeContext(client({...rows,originals:[{...original,brief:{title:'Prior',criteria:['Earlier']},coverage:null}]}),'owner','attempt');
 expect(prior.limitation).toBeTruthy();
 expect(prior.assignment).toMatchObject({title:'Prior',acceptanceCriteria:['Earlier'],scenario:'',requirements:[]});
 await expect(readPracticeReview(client(),'owner','attempt',{attemptId:'other'})).rejects.toMatchObject({status:404});
});
it('file-only work finds the formal attempt independently of text Evidence creation',async()=>{
 expect(await practiceContextsForSource(client(),'owner',{id:fileId,provenance:{kind:'practice-attachment'}})).toHaveLength(1);
 const context=await readPracticeReview(client(),'owner','attempt');expect(context.attachments[0].parsed_lines).toEqual([{line:1,text:'actual private bytes'}]);expect(context.authority).toContain('Never grade');
});
it('rejects foreign attempts and forged formal source lineage',async()=>{
 await expect(readPracticeContext(client(),'other','attempt')).rejects.toMatchObject({status:404});
 await expect(practiceContextsForSource(client(),'owner',{id:'forged',provenance:{kind:'assignment-response',attemptId:'attempt',courseId:'course',assignmentId:'task'}})).rejects.toMatchObject({status:409});
});
it.each(['passed','pending','failed'])('preserves %s as separate evidence context without assigning capabilities',async outcome=>{
 const context=await readPracticeContext(client({...rows,performance_results:[{...rows.performance_results[0],outcome}]}),'owner','attempt');expect(context.performanceResult.outcome).toBe(outcome);
});
it('resolves owned Node Practice evidence without inventing or querying an Edge',async()=>{
 const nodeAction={...action,edge_id:null,node_id:'target'};
 const tables={...rows,edge_action_runs:[{...rows.edge_action_runs[0],edge_id:null,node_id:'target',
  execution_snapshot:{action:nodeAction,binding,sourceId:null,targetId:'target'}}],knowledge_edge_actions:[nodeAction]};
 const before=JSON.stringify(tables);const owned=client(tables),from=owned.from.bind(owned);owned.from=((table:string)=>{if(table==='knowledge_edges')throw new Error('Node context must not query an Edge');return from(table);}) as typeof owned.from;
 const context=await readPracticeContext(owned,'owner','attempt');
 expect(context).toMatchObject({knowledgeIds:['target'],action:{node_id:'target',edge_id:null},edge:null,actionRun:{id:'run'}});
 expect(JSON.stringify(tables)).toBe(before);
 expect(await practiceContextsForSource(client(tables),'owner',{id:'attempt',provenance:{kind:'assignment-response',attemptId:'attempt',courseId:'course',assignmentId:'task'}})).toHaveLength(1);
});
it.each(['different-node','missing-coverage','mixed-scope'])('rejects invalid Node Practice %s lineage',async reason=>{
 const nodeAction={...action,edge_id:reason==='mixed-scope'?'edge':null,node_id:reason==='different-node'?'other':'target'};
 const tables={...rows,edge_action_runs:[{...rows.edge_action_runs[0],edge_id:null,node_id:'target',
  execution_snapshot:{action:nodeAction,binding,sourceId:null,targetId:'target'}}],knowledge_edge_actions:[nodeAction],
  assignment_coverages:reason==='missing-coverage'?[]:rows.assignment_coverages,
  originals:[{...original,coverage:reason==='missing-coverage'?[]:original.coverage}]};
 await expect(readPracticeContext(client(tables),'owner','attempt')).rejects.toMatchObject({status:409});
});
