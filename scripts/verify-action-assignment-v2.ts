/** Only the disposable, independently logged-in accounts of check-sessions.py.
 * The caller drops the entire cloned database, including all historical rows. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { learningDataHash } from '../api/_lib/learningData.js';

const { PLAN_C_SESSION_DB: database, PLAN_C_LOCAL_INSTANCE: instance = "", LOCAL_TOKEN, LOCAL_ANON, student, teacher } = process.env;
assert.ok(database && LOCAL_ANON && LOCAL_TOKEN && student && teacher);
assert.match(database, /^eduflow_session_[0-9a-f]{32}$/);
assert.match(instance, /^[0-9]{0,8}$/);
const container = 'supabase_db_eduflow-plan-c-bootstrap' + (instance ? `-${instance}` : '');
const psql = ['exec','-i',container,'psql','-X','-U','postgres','-d',database,'-v','ON_ERROR_STOP=1','-At'];
const url = 'http://127.0.0.1:54321';
const session = JSON.parse(process.env.sessions!);
function localClient(key: string, token: string) {
  assert.ok(token);
  return createClient(url, key, { accessToken: async () => token, global: {
    fetch: (input, init) => {
      const path = String(input);
      assert.ok(path.startsWith(url + '/rest/v1/'));
      return fetch(path.replace(url + '/rest/v1/', 'http://127.0.0.1:25468/'), { ...init, redirect: 'error' });
    }
  } });
}
const server = localClient(LOCAL_TOKEN, LOCAL_TOKEN);
const [learner, reviewer] = [student, teacher];
const clients = [learner, reviewer].map(id => localClient(LOCAL_ANON, session[id]));
const courseId = randomUUID(), assignmentId = randomUUID(), otherTask = randomUUID(), targetId = randomUUID();
const edges = [0, 1].map(() => ({id:randomUUID(), source_node_id:randomUUID()}));
const selectedNodeIds = [...edges.map(e => e.source_node_id), targetId];
const sql = (value: unknown) => "'" + String(value).replace(/'/g, "''") + "'";
let checks = 0;
function check(value: unknown, description: string) { assert.ok(value, description); checks++; }
async function rpc(name: string, args: object) { const result = await server.rpc(name, args); assert.ifError(result.error); return result.data; }
{
  // Match the existing fixture contract; no hosted course or publisher is needed.
  execFileSync('docker', psql, { input: `begin;
    insert into knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,provenance,current_revision_id,status)
      select n, 'Local node', 'Only for this transaction', 'conceptual', '[]','global','[]',n||':r1','active'
        from unnest(array[${selectedNodeIds.map(sql)}]) n;
    insert into knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
      select n||':r1',n,1,'Local node','Only for this transaction','conceptual','[]',${sql(reviewer)},'Fixture'
        from unnest(array[${selectedNodeIds.map(sql)}]) n;
    insert into knowledge_edges(id,source_node_id,target_node_id,relation,reason,prerequisite_strength)
      values ${edges.map(e => `(${sql(e.id)},${sql(e.source_node_id)},${sql(targetId)},'prerequisite','Local dependency','hard')`)};
    insert into courses(id,title,description,revision,author_user_id,course_type,lifecycle,target_outcome)
      values(${sql(courseId)},'Local author','Local test','r1',${sql(reviewer)},'standard','published','Sample output');
    insert into curriculum_chapters(course_id,id,title,description,display_order,color,outcome)
      values(${sql(courseId)},'ch','Action','',0,'blue','');
    insert into curriculum_lessons(course_id,id,chapter_id,title,display_order)
      values(${sql(courseId)},'lesson','ch','Action',0);
    insert into curriculum_coverages(course_id,id,lesson_id,node_id,role,display_order)
      values(${sql(courseId)},'position','lesson',${sql(targetId)},'introduce',0);
    insert into course_assignments(course_id,id,display_order,title,description,requirements,expected_output,acceptance_criteria,mode,experience,completion_criterion,point_placement)
      select ${sql(courseId)},task,position,'Practice '||position,'Local task','[]','Answer','["Complete answer"]','instruction',
        '{"type":"answer"}','submitted',jsonb_build_object('nodeId',${sql(targetId)}::text,'required',false)
        from unnest(array[${sql(assignmentId)},${sql(otherTask)}]) with ordinality as tasks(task,position);
    insert into assignment_coverages(course_id,id,assignment_id,node_id,role,required)
      select course_id,id,id,${sql(targetId)},'practice',false from course_assignments where course_id=${sql(courseId)};
    commit;` });
  // The original reviewer is an administrator. The course is theirs, too.
  assert.ifError((await server.from('profiles').update({role:'admin'}).eq('id',reviewer)).error);
  const edgeResult = await server.from('knowledge_edges').select('id').eq('target_node_id',targetId)
    .eq('relation','prerequisite').eq('lifecycle_status','active');
  assert.ifError(edgeResult.error);
  assert.deepEqual(edgeResult.data?.map(row=>row.id).sort(), edges.map(edge=>edge.id).sort());
  const {data:course,error} = await clients[0].from('courses').select('revision').eq('id',courseId).single();
  assert.ifError(error); assert.ok(course?.revision);
  const issued = course.revision;
  await rpc('record_course_activity',{ p_actor:learner,p_course:courseId,p_revision:issued,p_operation:'join',p_activity_version:'none' });
  const bindingArgs = (actionId: string, executor: object) => ({p_actor:reviewer,p_binding:{
    course_id:courseId,action_id:actionId,context:'',contact:'',instructions:'',resources:[],available:true,...executor}});
  const templates: { action: { id: string; updated_at: string }; binding: { updated_at: string } }[] = [];
  for (const edge of [edges[0], edges[0], edges[1]]) {
    const result = await server.from('knowledge_edge_actions').insert({ edge_id: edge.id, type: 'practice_task', title: 'Acceptance local Assignment executor', description: 'Local transaction fixture only', estimated_minutes: 5, difficulty: 1, expected_evidence: 'Existing Assignment PerformanceResult' }).select().single();
    assert.ifError(result.error);
    if (edge === edges[1]) {
      const bad = await server.rpc('save_owned_action_binding',bindingArgs(result.data.id,{assignment_id:assignmentId}));
      check(bad.error?.code==='23514' && bad.error.message==='practice_action_scope_conflict',
        'One task cannot provide active executors on two different edges');
    }
    const binding = await rpc('save_owned_action_binding',bindingArgs(result.data.id,{assignment_id:edge===edges[0]?assignmentId:otherTask}));
    templates.push({ action: result.data, binding });
  }
  const adoption = (base: string|null, ...actions: string[]) => ({
    p_user_id:learner,p_course_id:courseId,p_base_version_id:base,p_source:base?'adjustment':'initial',
    p_include_node_ids:[],p_exclude_node_ids:[],p_structure_fingerprint:'acceptance-local-v3',p_restored_from_version_id:null,
    p_snapshot:{valid:true,selectedNodeIds,
      prerequisiteEdges:edges.map(e=>({id:e.id,source:e.source_node_id,target:targetId,strength:'hard'})),
      executionSteps:[...actions,templates[2].action.id].map((actionId,order) => {
      const edge = edges[Number(actionId===templates[2].action.id)];
      return {edgeId:edge.id, actionId, sourceNodeId:edge.source_node_id, targetNodeId:targetId, order};
    })},
  });
  const initial = await rpc('adopt_personal_course_route',adoption(null,templates[1].action.id,templates[0].action.id));
  const args = (i: number, expected: string | null = null) => ({ p_user_id: learner, p_course_id: courseId, p_action_id: templates[i].action.id, p_selection_key: randomUUID(), p_action_version: templates[i].action.updated_at, p_binding_version: templates[i].binding.updated_at, p_expected_active_run_id: expected });
  const pick = (i:number, repeat:string|null=null, expected:string|null=null) => ({
    ...args(i,expected),p_repeat_run_id:repeat,p_expected_version_id:initial.id });
  const start = (id:string, version=initial.id, task=assignmentId) => ({
    p_actor:learner,p_course:courseId,p_task:task,p_repeat:null,p_revision:issued,p_run:id,p_route:version });
  const choice = 'select_route_action_v3', command = 'record_conversation_action_assignment_attempt';
  check((await server.rpc(choice,pick(1))).error?.code==='23514','Unacquired source blocks selection');
  assert.ifError((await server.from('user_knowledge_states').insert([...new Set(edges.map(edge => edge.source_node_id))].map(node_id => ({ user_id: learner, node_id, status: 'learned', mastery_origin: 'direct' })))).error);
  const selection = pick(1);
  check((await clients[0].rpc('select_edge_action_v2',args(0))).error,'Learner cannot bypass v3 using the old selector');
  const parallel = await Promise.all([rpc(choice,selection),rpc(choice,selection)]);
  check(parallel[0].id === parallel[1].id, 'Concurrent same-key selection is idempotent');
  check((await server.from('user_knowledge_states').select('node_id').eq('user_id', learner).eq('node_id', targetId)).data?.length === 0, 'Selection grants no target capability');
  const context = {p_actor:learner,p_course:courseId,p_task:assignmentId,p_revision:issued};
  await rpc('start_practice',context);
  const ordinary = {p_learner_user_id:learner,p_course_id:courseId,p_assignment_id:assignmentId,
    p_idempotency_key:randomUUID(),p_response:{kind:'answer',submissionMode:'conversation',text:'Ordinary answer'},
    p_outcome:'passed',p_score:1,p_feedback:{message:'Ordinary submission'},p_evaluator_kind:'rule'};
  async function retired(name:string,payload:object) {
    for (const client of [server,clients[0]]) {
      const denied = await client.rpc(name,payload);
      check(denied.error?.code==='PGRST202', name + ' has no direct signature after cutover');
    }
  }
  await retired('record_assignment_attempt',ordinary);
  const ordinaryReceipt=(await rpc('record_conversation_assignment_attempt',{...ordinary,p_revision:issued}))[0];
  check(!ordinaryReceipt.duplicate && ordinaryReceipt.outcome==='passed','Ordinary work independently supplies the accepted aggregate');
  let run = await rpc('start_practice',start(parallel[0].id));
  const foreignRun = await clients[1].from('edge_action_runs').select('id').eq('id',run.id);
  assert.ifError(foreignRun.error);
  check(foreignRun.data?.length===0,'RLS isolates ActionRun owner');
  const noMastery = async () => (await server.from('user_knowledge_states').select('status').eq('user_id',learner).eq('node_id',targetId).single()).data?.status === 'practicing';
  const submit = (runId: string, key: string, outcome = 'passed') => ({ p_user_id: learner, p_run_id: runId, p_revision: issued, p_idempotency_key: key, p_response: { kind: 'answer', submissionMode: 'conversation', text: 'Labelled local transaction fixture' }, p_outcome: outcome, p_score: outcome === 'passed' ? 1 : null, p_feedback: { code: 'local_fixture', message: 'Local transactional test, not hosted evidence' }, p_evaluator_kind: outcome === 'pending' ? 'manual' : 'rule' });
  check(await noMastery(), 'Start grants no target mastery');
  const {p_revision,...legacyAction}=submit(run.id,randomUUID());
  assert.equal(p_revision,issued);
  await retired('record_action_assignment_attempt',legacyAction);
  const firstKey = randomUUID();
  const first = (await rpc(command, submit(run.id, firstKey)))[0];
  check((await server.from('learning_attempts').select('action_run_id').eq('id', first.attempt_id).single()).data?.action_run_id === run.id, 'Attempt records exact ActionRun');
  check((await server.from('edge_action_runs').select('status').eq('id', run.id).single()).data?.status === 'completed', 'Passed Assignment completes its ActionRun');
  check(await noMastery(),'Starting practice is not evidence of target mastery');
  const originalRun = run;
  const active = await rpc(choice,pick(0));
  await rpc('start_practice',start(active.id));
  check((await server.rpc(choice,pick(1,originalRun.id))).error?.code==='PT409','Unconfirmed switch rejected');
  check((await server.rpc(choice,pick(1,originalRun.id,randomUUID()))).error?.code==='PT409','Stale switch rejected');
  const repeat = async (previous:string,expected:string|null=null) => {
    const next = await rpc(choice,pick(1,previous,expected));
    check(next.id!==previous,'Completed action creates a distinct repeated run');
    return rpc('start_practice',start(next.id));
  };
  run = await repeat(originalRun.id,active.id);
  check((await server.from('edge_action_runs').select('status').eq('id', active.id).single()).data?.status === 'cancelled', 'Confirmed switch preserves cancelled history');
  check((await server.rpc(command, submit(run.id, firstKey))).error?.code==='23505', 'Another run cannot reuse or steal historical attempt');
  const failedKey = randomUUID();
  const [failed] = await rpc(command, submit(run.id, failedKey, 'failed'));
  check(failed.outcome==='failed' && !failed.duplicate,'Failed work records its own exact result');
  const failedRun = run;
  const pendingKey = randomUUID();
  check((await server.rpc(command, submit(failedRun.id, pendingKey, 'pending'))).error?.code==='23514',
    'A failed result has already completed that Run');
  // Use the next authorized run selected from this same adopted scope.
  run = await repeat(failedRun.id);
  assert.notEqual(run.id, failedRun.id);
  const pending = (await rpc(command, submit(run.id, pendingKey, 'pending')))[0];
  check((await server.from('user_assignment_states').select('status').eq('user_id', learner).eq('course_id', courseId).eq('assignment_id', assignmentId).single()).data?.status === 'accepted', 'Repeat preserves accepted aggregate');
  check((await server.rpc(command, submit(run.id, randomUUID(), 'pending'))).error, 'Pending review blocks a different new submission');
  check((await rpc(command, submit(run.id, pendingKey, 'pending')))[0].duplicate, 'Saved pending submission retry is idempotent');
  const replayedFailure = (await rpc(command, submit(failedRun.id, failedKey, 'failed')))[0];
  check(replayedFailure.duplicate && replayedFailure.attempt_id===failed.attempt_id, 'Original failed attempt can be reread but cannot move to a new Run');
  check((await server.rpc(command, submit(run.id, failedKey, 'failed'))).error?.code==='23505',
    'The pending Run cannot claim the failed Run’s key');
  check((await server.from('edge_action_runs').select('assignment_attempt_id').eq('id', run.id).single()).data?.assignment_attempt_id === pending.attempt_id, 'Old failed retry cannot move the current attempt pointer backwards');
  check((await server.rpc(command, submit(run.id, randomUUID(), 'pending'))).error, 'Old failed retry cannot bypass pending review');
  const [basis] = await rpc('review_submission_basis',{p_attempts:[pending.attempt_id],p_reviewer:reviewer});
  assert.ok(basis.available && basis.revision===issued && basis.criteria.length===1);
  const reviewArgs={p_reviewer:reviewer,p_attempt:pending.attempt_id,p_expected_result:pending.result_id,
    p_request:randomUUID(),p_revision:basis.revision,p_proofs:[],
    p_judgments:basis.criteria.map((criterion:object,index:number)=>({...criterion,index,passed:true,evidence:'Matches original answer'}))};
  check((await server.rpc('review_work_and_standards',{...reviewArgs,p_reviewer:learner})).error?.code==='42501',
    'An attempt owner may not act as the reviewer');
  check((await server.rpc('review_work_and_standards',{...reviewArgs,p_expected_result:first.result_id})).error?.code==='PT409',
    'A result from another Run does not identify this receipt');
  const [graded]=await rpc('review_work_and_standards',reviewArgs);
  check(graded.outcome==='passed' && graded.result_id!==pending.result_id,'Pending action has a distinct formal review');
  check((await server.from('edge_action_runs').select('status').eq('id', run.id).single()).data?.status === 'completed', 'Exact review keeps the original completed execution');
  // The conversation entrypoint uses the actual server role, including auth-schema isolation.
  const conversationSelection=await repeat(run.id);
  const beforeConversation=JSON.stringify((await server.from('user_knowledge_states').select('*').eq('user_id',learner).order('node_id')).data);
  const conversationArgs={...submit(conversationSelection.id,randomUUID()),p_response:{kind:'answer',text:'Labelled local conversation response',submissionMode:'conversation'}};
  const conversationResult=(await rpc('record_conversation_action_assignment_attempt',conversationArgs))[0];
  check(conversationResult.attempt_id!==pending.attempt_id,'Conversation keeps prior immutable attempts');
  check((await rpc('record_conversation_action_assignment_attempt',conversationArgs))[0].duplicate,'Conversation Action retry has one exact Attempt');
  check((await server.from('learning_attempts').select('action_run_id').eq('id',conversationResult.attempt_id).single()).data?.action_run_id===conversationSelection.id,'Conversation records launched ActionRun');
  check((await server.from('edge_action_runs').select('status').eq('id',conversationSelection.id).single()).data?.status==='completed','Conversation result completes its execution only');
  check(JSON.stringify((await server.from('user_knowledge_states').select('*').eq('user_id',learner).order('node_id')).data)===beforeConversation,'Conversation completion preserves all capability state');
  check((await clients[0].rpc('record_conversation_action_assignment_attempt',conversationArgs)).error,'Authenticated client cannot invoke conversation evaluator writer');
  const archived = await server.from('knowledge_edge_actions').update({ status: 'archived' }).eq('id', templates[1].action.id); assert.ifError(archived.error);
  const [archivedRetry]=await rpc(command,submit(run.id,pendingKey,'pending'));
  check(archivedRetry.duplicate && archivedRetry.attempt_id===pending.attempt_id && archivedRetry.result_id===graded.result_id,
    'Saved attempt retry survives later Action archival');
  check((await server.rpc(command, { ...submit(run.id, pendingKey), p_response: { kind: 'answer', submissionMode:'conversation', text: 'Changed response' } })).error, 'Archived retry still rejects changed response');
  const restored = await server.from('knowledge_edge_actions').update({ status: 'active' }).eq('id', templates[1].action.id).select('updated_at').single(); assert.ifError(restored.error); templates[1].action.updated_at = restored.data.updated_at;
  // The same key is scoped to one learner, course and task. A valid original
  // and a competing fresh Run cannot steal each other's immutable lineage.
  const runA = await repeat(conversationSelection.id);
  const collision = await Promise.all([server.rpc(command,conversationArgs),server.rpc(command,{...conversationArgs,p_run_id:runA.id})]);
  assert.ifError(collision[0].error);
  check(collision[0].data[0].duplicate && collision[0].data[0].attempt_id===conversationResult.attempt_id &&
    collision[1].error?.code==='23505','Concurrent shared Assignment key belongs to exactly one Run');
  check((await server.from('learning_attempts').select('action_run_id').eq('id',conversationResult.attempt_id)
    .single()).data?.action_run_id===conversationSelection.id,'Losing Run cannot overwrite winning lineage');
  const sharedKey=randomUUID(), once=submit(runA.id,sharedKey);
  const raced = await Promise.all([rpc(command,once),rpc(command,once)]);
  check(raced[0][0].attempt_id===raced[1][0].attempt_id && raced[0][0].duplicate!==raced[1][0].duplicate,
    'Two first requests on the same Run commit exactly one original and one duplicate');
  const runB = await rpc('start_practice',start((await rpc(choice,pick(2))).id,initial.id,otherTask));
  const separate = (await rpc(command,submit(runB.id,sharedKey)))[0];
  const written = await server.from('learning_attempts').select('id,assignment_id,action_run_id')
    .eq('course_id',courseId).eq('user_id',learner).eq('idempotency_key',sharedKey);
  assert.ifError(written.error);
  check(written.data?.length===2 &&
    written.data.some(row=>row.assignment_id===assignmentId && row.action_run_id===runA.id && row.id===raced[0][0].attempt_id) &&
    written.data.some(row=>row.assignment_id===otherTask && row.action_run_id===runB.id && row.id===separate.attempt_id),
    'Distinct legal bindings preserve both executions and results');
  const versions=await server.from('personal_course_route_versions').select('id').eq('user_id',learner).eq('course_id',courseId);
  check(versions.data?.length===1 && versions.data[0].id===initial.id,'Execution never creates a Route Version');
  // Published local review content exercises the existing Micro evaluator/attempt pipeline.
  const pathId = `acceptance-micro-${randomUUID()}`, unitId = `${pathId}-unit`, stepIds = [`${pathId}-one`, `${pathId}-two`];
  assert.ifError((await server.from('micro_learning_paths').insert({ id: pathId, knowledge_id: targetId, course_id: courseId, scope: 'course', mode: 'learn', title: 'Acceptance local repeated Micro', estimated_minutes: 1, required: false, status: 'published' })).error);
  assert.ifError((await server.from('micro_units').insert({ id: unitId, path_id: pathId, title: 'Local test unit', position: 0, estimated_minutes: 1, required: true })).error);
  assert.ifError((await server.from('micro_steps').insert(stepIds.map((id, position) => ({ id, unit_id: unitId, position, kind: 'explanation', title: `Local test step ${position}`, content: 'Local transaction fixture.' })))).error);
  const expected = { interaction: null, kind: 'explanation', revision: 1 };
  const step = (stepId: string) => ({ p_user_id: learner, p_path_id: pathId, p_unit_id: unitId, p_step_id: stepId, p_context_course_id: courseId, p_key: randomUUID(), p_response: null, p_correct: true, p_outcome: 'observed', p_step_hash: learningDataHash(expected), p_duration: 100, p_decision_id: null, p_expected_step: expected, p_route_node_ids: selectedNodeIds });
  for (const id of stepIds) {
    const saved = await rpc('record_micro_step_attempt_v2', { ...step(id), p_expected_version_id: initial.id });
    check(!saved.duplicate && saved.attempt?.step_id === id, 'Formal progress has an original, verified observation per step');
  }
  const history = await server.from('user_micro_path_progress').select('completed_at,status').eq('user_id', learner).eq('path_id', pathId).single();
  assert.ifError(history.error);
  assert.ok(history.data?.status === 'completed' && history.data.completed_at);
  const historicalTime = history.data.completed_at;
  const template = await server.from('knowledge_edge_actions').insert({ edge_id: edges[0].id, type: 'micro_learning', title: 'Acceptance local repeated Micro', description: 'Local only', estimated_minutes: 1, difficulty: 1, expected_evidence: 'Scoped Micro observations' }).select().single(); assert.ifError(template.error);
  const microBinding=await rpc('save_owned_action_binding',bindingArgs(template.data.id,{micro_path_id:pathId}));
  const microVersion=await rpc('adopt_personal_course_route',adoption(initial.id,template.data.id));
  const microArgs = { p_user_id: learner, p_course_id: courseId, p_action_id: template.data.id, p_selection_key: randomUUID(), p_action_version: template.data.updated_at, p_binding_version: microBinding.updated_at, p_expected_active_run_id: null, p_expected_version_id:microVersion.id };
  const microRun=await rpc(choice,microArgs);
  const useMicro=(operation:string)=>rpc('transition_route_action_v3',{ p_user_id: learner, p_run_id: microRun.id, p_operation: operation, p_expected_version_id:microVersion.id });
  await useMicro('start');
  assert.ifError((await server.from('user_micro_path_progress').update({ status: 'completed' }).eq('user_id', learner).eq('path_id', pathId)).error);
  check((await useMicro('sync-micro')).status==='in_progress', 'Historical Micro progress and legacy observer cannot complete fresh run');
  const microStep = (stepId: string) => ({ ...step(stepId), p_expected_version_id: microVersion.id, p_run_id: microRun.id });
  const firstStepArgs = microStep(stepIds[0]);
  const observation = await rpc('record_action_micro_step', firstStepArgs);
  check(observation.actionRun.status === 'in_progress' && observation.actionStepIds.length === 1, 'Micro action requires all current-run steps');
  const retry = await rpc('record_action_micro_step', firstStepArgs);
  check(retry.attempt.id === observation.attempt.id, 'Repeated Micro network retry preserves observation identity');
  const complete = await rpc('record_action_micro_step', microStep(stepIds[1]));
  check(complete.actionRun.status === 'completed' && complete.actionStepIds.length === 2, 'Actual repeated Micro work completes only its run');
  check(Date.parse((await server.from('user_micro_path_progress').select('completed_at').eq('user_id', learner).eq('path_id', pathId).single()).data!.completed_at) === Date.parse(historicalTime), 'Micro review preserves historical formal progress');
  check(await noMastery(),'Repeated Micro Action grants no capability');
  const replay=await rpc(choice,{...microArgs,p_selection_key:randomUUID(),p_repeat_run_id:microRun.id});
  check(replay.id !== microRun.id, 'Completed Micro action can be selected for another distinct execution');
  // V3 contracts reuse real facts/resources above. The fixture snapshot is trusted
  // server output; this section tests atomic choice authority, not planner ranking.
  // Keep the selected replay in the adopted snapshot. Removing an active
  // executor is no longer legal, but adding a different future step is.
  check((await server.rpc('adopt_personal_course_route',adoption(microVersion.id,templates[0].action.id))).error?.code==='PT409',
    'Cannot discard a selected execution through Route adoption');
  const formal=await rpc('adopt_personal_course_route',adoption(microVersion.id,templates[0].action.id,template.data.id));
  const chosen = { ...args(0,replay.id), p_expected_version_id: formal.id };
  check((await clients[0].rpc('select_route_action_v3',chosen)).error,'Learner cannot invoke privileged route choice writer');
  check((await server.rpc('select_route_action_v3',{...args(1,replay.id),p_expected_version_id:formal.id})).error,'Unselected alternative cannot replace formal Action');
  check((await server.from('edge_action_runs').select('status').eq('id',replay.id).single()).data?.status==='selected','Adoption and rejected alternatives never cancel existing work');
  const selected = await Promise.all([rpc('select_route_action_v3',chosen),rpc('select_route_action_v3',chosen)]);
  check(selected[0].id===selected[1].id,'Concurrent V3 retries select one Run');
  check(selected[0].execution_snapshot.routeVersionId===formal.id,'New Run records adopted version reference');
  // Hold the adoption lock until the competing first start has entered the RPC.
  const changed = adoption(formal.id,templates[0].action.id,templates[1].action.id);
  const lockedAdoption = spawn('docker',psql,{stdio:['pipe','pipe','pipe']});
  let lockedOutput=''; let lockedError='';
  lockedAdoption.stderr.on('data',chunk=>{lockedError+=chunk;});
  const locked = new Promise<void>((resolve,reject)=>{
    lockedAdoption.stdout.on('data',chunk=>{lockedOutput+=chunk;if(lockedOutput.includes('route-lock-held'))resolve();});
    lockedAdoption.on('error',reject);lockedAdoption.on('exit',code=>{if(code && !lockedOutput.includes('route-lock-held'))reject(new Error(lockedError));});
  });
  const finished = new Promise<void>((resolve,reject)=>lockedAdoption.on('exit',code=>code===0?resolve():reject(new Error(lockedError))));
  lockedAdoption.stdin.end(`begin;
    select pg_advisory_xact_lock(hashtextextended('capability-confirm:${learner}',0));
    select pg_advisory_xact_lock(hashtextextended('criterion-evidence:${learner}',0));
    select pg_advisory_xact_lock(hashtextextended('personal-route:${learner}:${courseId}',0)); select 'route-lock-held'; select pg_sleep(1); select adopt_personal_course_route(${sql(learner)}::uuid,${sql(courseId)},${sql(formal.id)}::uuid,'adjustment','{}'::text[],'{}'::text[],${sql(JSON.stringify(changed.p_snapshot))}::jsonb,'acceptance-local-v3',null); commit;`);
  await locked;
  const racedStart = await server.rpc('start_practice',start(selected[0].id,formal.id));
  await finished;
  check(racedStart.error?.code==='PT409','First start racing adoption rechecks the version after the route lock');
  check((await server.from('edge_action_runs').select('status').eq('id',selected[0].id).single()).data?.status==='selected','Rejected stale start never becomes in_progress');
  check((await rpc('select_route_action_v3',chosen)).id===selected[0].id,'Committed selection retry stays idempotent after adoption');
  const pointer = await server.from('personal_course_routes').select('active_version_id').eq('user_id',learner).eq('course_id',courseId).single();assert.ifError(pointer.error);
  const nextChoice=await rpc(choice,{...args(1,selected[0].id),p_expected_version_id:pointer.data.active_version_id,p_repeat_run_id:runA.id});
  await rpc('start_practice',start(nextChoice.id,pointer.data.active_version_id));
  await rpc(command,submit(nextChoice.id,randomUUID()));
  const newer=await rpc('adopt_personal_course_route',adoption(pointer.data.active_version_id,templates[0].action.id));
  const again=await rpc('select_route_action_v3',{...args(1),p_expected_version_id:newer.id,p_repeat_run_id:nextChoice.id});
  check(again.id!==nextChoice.id,'Legal repeat creates a distinct Run independent of current future choice');
  await rpc('start_practice',start(again.id,newer.id));
  check((await server.from('personal_course_routes').select('active_version_id').eq('user_id',learner).eq('course_id',courseId).single()).data?.active_version_id===newer.id,'Repeat and start leave route selection/version unchanged');
  check(await noMastery(),'V3 execution still grants no capability');
  await rpc(command,submit(again.id,randomUUID()));
  const microFormal=await rpc('adopt_personal_course_route',adoption(newer.id,template.data.id));
  const microChosen={...microArgs,p_selection_key:randomUUID(),p_repeat_run_id:microRun.id,p_expected_version_id:microFormal.id};
  const concurrentMicro=await rpc('select_route_action_v3',microChosen);
  await rpc('transition_route_action_v3',{p_user_id:learner,p_run_id:concurrentMicro.id,p_operation:'start',p_expected_version_id:microFormal.id});
  for(const operation of ['sync-micro','start','select']) {
    const stepArgs={...microStep(stepIds[0]),p_run_id:concurrentMicro.id,p_expected_version_id:microFormal.id};
    const held=spawn('docker',psql,{stdio:['pipe','pipe','pipe']});
    let output='',errors='';held.stderr.on('data',chunk=>{errors+=chunk;});
    const acquired=new Promise<void>((resolve,reject)=>{held.stdout.on('data',chunk=>{output+=chunk;if(output.includes('micro-lock-held'))resolve();});held.on('error',reject);held.on('exit',code=>{if(code && !output.includes('micro-lock-held'))reject(new Error(errors));});});
    const done=new Promise<void>((resolve,reject)=>held.on('exit',code=>code===0?resolve():reject(new Error(errors))));
    held.stdin.end(`begin; set local statement_timeout='8s'; select pg_advisory_xact_lock(hashtextextended('criterion-evidence:${learner}',0)); select id from edge_action_runs where id=${sql(concurrentMicro.id)}::uuid for update; select 'micro-lock-held'; select pg_sleep(.3); select record_action_micro_step(${sql(learner)}::uuid,${sql(pathId)},${sql(unitId)},${sql(stepIds[0])},${sql(courseId)},${sql(stepArgs.p_key)},null,true,'observed',${sql(stepArgs.p_step_hash)},100,null,${sql(JSON.stringify(expected))}::jsonb,${sql('{'+selectedNodeIds.join(',')+'}')}::text[],${sql(microFormal.id)}::uuid,${sql(concurrentMicro.id)}::uuid); commit;`);
    await acquired;
    const competed=operation==='select'?await server.rpc('select_route_action_v3',{...microChosen,p_selection_key:randomUUID(),p_expected_active_run_id:concurrentMicro.id}):await server.rpc('transition_route_action_v3',{p_user_id:learner,p_run_id:concurrentMicro.id,p_operation:operation,p_expected_version_id:microFormal.id});
    await done;check(!competed.error,`Micro submission and V3 ${operation} share locks without deadlock`);
  }
  check((await server.from('personal_course_routes').select('active_version_id').eq('user_id',learner).eq('course_id',courseId).single()).data?.active_version_id===microFormal.id,'Concurrent Micro operations leave selected Action/version unchanged');
  console.log(JSON.stringify({ status: 'PASS', checks, scope: 'local labelled fixtures; no Hosted writes' }));
}
