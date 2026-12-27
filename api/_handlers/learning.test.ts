import { releaseHeaders } from "../_lib/http.js";
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
const mocks = vi.hoisted(() => ({ user: vi.fn(), server: vi.fn(), actionRun: vi.fn() }));
vi.mock('../_lib/supabase.js', () => ({ createUserSupabase: mocks.user, createServerSupabase: mocks.server }));
vi.mock('../_lib/edgeActionRuns.js', () => ({ requireAssignmentActionRun: mocks.actionRun }));
vi.mock('../_lib/routePlanning.js',async importOriginal=>({
  ...await importOriginal<typeof import('../_lib/routePlanning.js')>(),
  readActiveVersion:vi.fn(async()=>({id:'version'}))
}));
import handler from './learning';
import {requireMicroTeachingEligibility} from '../_lib/courseMembership.js';
type Row = Record<string, unknown>;
let tables: Record<string,Row[]>; let writes: string[];
const preview = process.env.EDUFLOW_PLAN_C_PREVIEW === 'local';
const browserAI = process.env.VITE_EDUFLOW_BROWSER_RUNTIME === 'true' || process.env.EDUFLOW_BROWSER_RUNTIME === '1';
function unexpected(name: string): never { throw new Error('Unexpected RPC: ' + name); }
function actionStart(name:string) {
  if (name==='start_practice') return {data:{id:'run',status:'in_progress'},error:null};
  return unexpected(name);
}
function query(table:string, source?: Row[]) {
  let rows = source ?? tables[table] ?? []; let single = false; let limitCount: number | undefined;
  const read = (row:Row,key:string) => {
    if (key.startsWith("version.")) return (row.version as Row)?.[key.slice(8)];
    if (key.includes("->>")) {
      const [column,field] = key.split("->>");
      return (row[column] as Row | undefined)?.[field];
    }
    return row[key];
  };
  const q = {
    select: () => q,
    eq: (key:string,value:unknown) => { rows=rows.filter(row => read(row,key)===value); return q; },
    in: (key:string,values:unknown[]) => { rows=rows.filter(row => values.includes(read(row,key))); return q; },
    is: (key:string,value:unknown) => { rows=rows.filter(row => (read(row,key) ?? null)===value); return q; },
    not: (key:string,operator:string,value:unknown) => { if (operator === "is" && value === null) rows=rows.filter(row => read(row,key)!=null); return q; },
    limit: (value:number) => { limitCount=value; return q; },
    order: (key:string,options?:{ascending?:boolean}) => {
      rows=[...rows].sort((a,b) => {
        const left=read(a,key) as string|number|null|undefined; const right=read(b,key) as string|number|null|undefined;
        if (left===right) return 0;
        const result=left==null?-1:right==null?1:left<right?-1:1;
        return options?.ascending === false ? -result : result;
      });
      return q;
    },
    range: (from:number,to:number) => Promise.resolve({ data: rows.slice(from,to+1), error:null }),
    maybeSingle: () => { single=true; return q; },
    single: () => { single=true; return q; },
    upsert: (value:Row) => { writes.push(table); tables[table]=[value]; rows=[value]; return q; },
    then: (resolve:(r:unknown)=>unknown) => {
      const displayed=limitCount === undefined ? rows : rows.slice(0,limitCount);
      return Promise.resolve(resolve({ data:single ? displayed[0]??null : displayed, error:null }));
    },
  };return q;
}
function issuedStatus(assignment_id:string,status:string) {
  const updated_at='2025-03-01T00:00:00Z';
  const old=status==='completed';
  const term=old?null:'submitted';
  tables.courses=[{...tables.courses[0],course_type:'standard',class_scoped:false,revision:'v1'}];
  tables.edition??=[];
  tables.user_assignment_states=[{user_id:'learner',course_id:'course',assignment_id,status,updated_at}];
  tables.practiceFacts=[{course_id:'course',assignment_id,revision:'v1',task_term:term,attempt_term:term,
    original_platform:old,matched:!old,attempt_present:!old,state_status:status,state_updated_at:updated_at,
    result_outcome:status==='submitted'?'pending':status==='accepted'?'passed':status==='needs_revision'?'failed':null,
    submitted_at:old?null:updated_at,reviewed_at:status==='accepted'?updated_at:null}];
}
async function call(action:string,extra:Row={}) {
  let status=200;let body:unknown;
  const response={status:(value:number)=>{status=value;return response;},json:(value:unknown)=>{body=value;return response;},setHeader:()=>response} as unknown as VercelResponse;
  await handler({method:'POST',headers: releaseHeaders(),body:{action,courseId:'course',assignmentId:'task',courseRevision:'v1',...extra}} as VercelRequest,response);
  return {status,body};
}
async function callGet(queryParams:Row={}) {
  let status=200;let body:unknown;
  const response={status:(value:number)=>{status=value;return response;},json:(value:unknown)=>{body=value;return response;},setHeader:()=>response} as unknown as VercelResponse;
  await handler({method:'GET',headers: releaseHeaders(),query:queryParams} as unknown as VercelRequest,response);
  return {status,body};
}
describe('Assignment API guard before all mutations', () => {
  beforeEach(() => {
    writes=[]; tables={knowledge_nodes:[{id:'node',status:'active'}],courses:[{id:'course',lifecycle:'published',revision:'v1'}],course_assignments:[{id:'task',course_id:'course'}],assignment_coverages:[{course_id:'course',assignment_id:'task',node_id:'node'}],curriculum_coverages:[{course_id:'course',node_id:'node'}],user_knowledge_states:[{user_id:'learner',node_id:'node',status:'learned'}]};
    mocks.user.mockResolvedValue({user:{id:'learner'},client:{from:query}});
    mocks.server.mockReturnValue({from:query,rpc:vi.fn((name:string,args:Row)=>{
      if(name==='owner_practice_context'){
        expect(args).toEqual({p_actor:'learner',p_attempts:['attempt']});
        return query('originals',tables.learning_attempts.map(row=>({
          attempt_id:row.id,course_id:row.course_id,assignment_id:row.assignment_id,action_run_id:row.action_run_id,revision:'v1',
        })));
      }
      if(name==='issued_platform_micro'){
        expect(args).toEqual({p_actor:'learner',p_courses:['course']});
        return query("issuedMicro",tables.curriculum_coverages.map(row=>({
          course_id:"course",course_revision:"v1",point_id:row.node_id,binding:"empty",path_id:null,
        })));
      }
      if(name==='learner_practice_facts') {
        expect(args).toEqual({p_actor:'learner',p_courses:['course']});
        return query('practiceFacts');
      }
      if(name==='platform_course_editions' && tables.edition){
        expect(args).toEqual({p_actor:'learner',p_courses:['course']});
        return Promise.resolve({data:tables.edition,error:null});
      }
      if(name==='start_practice'){
        expect(args).toEqual({p_actor:'learner',p_course:'course',p_task:'task',p_repeat:null,p_revision:'v1',p_run:null,p_route:null});
        writes.push('rpc:start_practice');
        return Promise.resolve({data:null,error:null});
      }
      throw Error('Unexpected submission');
    })});
  });
  it.each(['not_started','started','needs_revision'])('allows ready %s', async status => {
    issuedStatus('task',status);
    expect((await call('start-assignment',{courseRevision:'older'})).status).toBe(409);
    expect((await call('start-assignment',{expectedUserId:'other'})).status).toBe(409);
    if(process.env.EDUFLOW_PLAN_C_PREVIEW)
      expect((await call('start-assignment',{courseRevision:undefined})).status).toBe(409);
    expect(writes).toEqual([]);
    expect(await call('start-assignment')).toMatchObject({status:200,body:{status:'started'}});
    expect(writes).toEqual(['rpc:start_practice']);
  });
  it.each(['submitted','accepted','completed'])('rejects %s restart without writes', async status => {
    issuedStatus('task',status);
    expect((await call('start-assignment')).status).toBe(409);expect(writes).toEqual([]);
  });
  it.each(['start-assignment','submit-assignment'])('blocks unlearned %s without membership, state, attempt or result writes', async action => {
    tables.user_knowledge_states=[];
    expect((await call(action)).status).toBe(403);expect(writes).toEqual([]);
  });
  it.each(['learned','new'])('blocks practice behind an unmet prerequisite on the course route (%s)', async state => {
    if(state==='new'){
      tables.user_knowledge_states=[];
      tables.assignment_coverages=[];
      tables.course_assignments[0].point_placement={nodeId:'node',required:true};
    }
    tables.knowledge_nodes.push({id:'prior',status:'active'});
    tables.knowledge_edges=[{id:'edge',source_node_id:'prior',target_node_id:'node',
      prerequisite_strength:'hard',relation:'prerequisite',lifecycle_status:'active'}];
    tables.curriculum_coverages.unshift({course_id:'course',node_id:'prior',display_order:0});
    tables.curriculum_coverages[1].display_order=1;
    const result=await call('start-assignment');
    if(preview) {
      expect(result.status).toBe(403);
      expect(writes).toEqual([]);
    } else expect(result.status).toBe(state==='new'?403:200);
  });
  it.each([
    ['completed','missing','none',false],
    ['completed','learned','none',false],
    ['completed','learned','submitted',true],
    ['mastered','learned','none',false],
    ['mastered','mastered','none',true],
    ['accepted','mastered','submitted',false],
    ['accepted','learned','accepted',true],
    ['soft','missing','none',true],
  ] as const)('checks issued %s before starting practice and Micro (prior %s, task %s)', async (kind,knowledge,status,ready)=>{
    const course={...tables.courses[0],course_type:'standard',revision:'v1'};
    tables.courses=[course];
    const ids=['prior','node'];
    tables.knowledge_nodes=ids.map(id=>({id,status:'active'}));
    tables.curriculum_coverages=ids.map((node_id,display_order)=>({node_id,display_order,course_id:'course'}));
    const identity={user_id:'learner',course_id:'course'};
    const snapshot={valid:true,executionSteps:[],selectedNodeIds:ids,orderedNodeIds:ids,prerequisiteEdges:[]};
    tables.personal_course_routes=[{...identity,active_version_id:'r1',version:{...identity,id:'r1',
      include_node_ids:[],exclude_node_ids:[],snapshot}}];
    if(knowledge!=='missing') tables.user_knowledge_states.push({...identity,node_id:'prior',status:knowledge});
    if(status!=='none')issuedStatus('assessment',status);
    const condition=kind==='accepted'?{kind,taskId:'assessment'}:{kind:kind==='soft'?'completed':kind};
    tables.edition=[{course_id:'course',revision:'v1',content:{courses:course,
      curriculum_coverages:tables.curriculum_coverages,curriculum_lessons:[],
      course_assignments:[...tables.course_assignments,{id:'assessment',course_id:'course',
        completion_criterion:'submitted',point_placement:{nodeId:'prior',required:true}}],
      assignment_coverages:tables.assignment_coverages,assignment_dependencies:[]},
      course_map:{chapters:[{nodes:ids.map(id=>({id}))}],relations:[{
        id:'prior-node',source:'prior',target:'node',strength:kind==='soft'?'soft':'hard',condition,
      }]}}];
    const eligible=!preview || ready;
    const result=await call('start-assignment');
    expect.soft(result.status).toBe(eligible?200:403);
    if(!eligible) {
      expect.soft(writes).toEqual([]);
      expect.soft(result.body).toMatchObject({error:{code:'assignment_prerequisite_required'}});
      tables.user_assignment_states=[...tables.user_assignment_states??[],
        {...identity,assignment_id:'task',status:'started'}];
      const submit=await call('submit-assignment',{idempotencyKey:'gated-attempt',response:{kind:'answer',text:'Response'}});
      expect(submit).toMatchObject({status:403,body:{error:{code:'assignment_prerequisite_required'}}});
      expect(writes).toEqual([]);
    }
    const micro=requireMicroTeachingEligibility({from:query} as never,'learner','course','node');
    if(eligible)await expect(micro).resolves.toMatchObject({activeVersionId:'r1'});
    else await expect(micro).rejects.toMatchObject({code:'teaching_prerequisite_required'});
    expect(snapshot.prerequisiteEdges).toEqual([]);
  });
  it('blocks hard dependencies', async () => {
    tables.assignment_dependencies=[{course_id:'course',source_assignment_id:'prior',target_assignment_id:'task',strength:'hard'}];
    expect((await call('start-assignment')).status).toBe(403);expect(writes).toEqual([]);
  });
  it('rejects a direct submit without started state', async () => {
    expect((await call('submit-assignment',{idempotencyKey:'new-attempt',response:{kind:'answer',text:'Response'}})).status).toBe(409);expect(writes).toEqual([]);
  });
  it.each(['another-course', 'another-assignment', 'independent', 'different-owner', 'not-finished'])('rejects a mismatched Workflow run (%s) without writing an attempt', async invalid => {
    const runId = '10000000-0000-4000-8000-000000000002';
    tables.course_assignments[0] = { id: 'task', course_id: 'course', mode: 'workflow', workflow_template_id: 'shared-template' };
    tables.user_assignment_states = [{ user_id: 'learner', course_id: 'course', assignment_id: 'task', status: 'started' }];
    tables.workflow_live_runs = [{
      run_id: runId, workflow_id: 'shared-template', revision: 1, mode: 'live', status: invalid === 'not-finished' ? 'waiting' : 'success',
      owner_user_id: invalid === 'different-owner' ? 'someone-else' : 'learner',
      launch_context: invalid === 'independent' ? null : {
        courseId: invalid === 'another-course' ? 'second-course' : 'course',
        assignmentId: invalid === 'another-assignment' ? 'second-task' : 'task', workflowTemplateId: 'shared-template',
      },
    }];
    expect(await call('submit-assignment', { idempotencyKey: 'workflow-attempt', response: { kind: 'workflow', runId } })).toMatchObject({ status: 404 });
    expect(writes).toEqual([]);
  });
  it('persists the safe nested frozen reference closure for a successful course Workflow submission', async () => {
    const runId = '10000000-0000-4000-8000-000000000002';
    const hash = 'root-hash';
    const referenceNode = (id: string, workflowId: string, revision: number, environmentRef: string) => ({ id, type: 'core.subgraph', config: { workflowRef: { workflowId, revision }, environmentRef } });
    const root = { schemaVersion: '2.0', workflowId: 'shared-template', revision: 1, name: 'Root workflow', nodes: [referenceNode('call-child', 'child', 2, 'local')] };
    const child = { schemaVersion: '2.0', workflowId: 'child', revision: 2, name: 'Child workflow', nodes: [referenceNode('call-grand', 'grand', 1, 'remote')], variables: { apiKey: 'sk-child' } };
    const grand = { schemaVersion: '2.0', workflowId: 'grand', revision: 1, name: 'Grand workflow', nodes: [] };
    tables.course_assignments[0] = { id: 'task', course_id: 'course', mode: 'workflow', workflow_template_id: 'shared-template' };
    tables.user_assignment_states = [{ user_id: 'learner', course_id: 'course', assignment_id: 'task', status: 'started' }];
    tables.workflow_live_runs = [{
      run_id: runId, owner_user_id: 'learner', workflow_id: 'shared-template', revision: 1, mode: 'live', status: 'success',
      definition_hash: hash, environment_ref: 'local', launch_context: { courseId: 'course', assignmentId: 'task', workflowTemplateId: 'shared-template' },
      output: { answer: 42 },
      registry_snapshot: { workflowReferences: {
        version: 1, root: { workflowId: 'shared-template', revision: 1 }, rootEnvironmentRef: 'local',
        targets: [
          { workflowId: 'child', revision: 2, environmentRef: 'local', definition: child },
          { workflowId: 'grand', revision: 1, environmentRef: 'remote', definition: grand },
        ],
        environments: [{ environmentRef: 'remote', environmentRevision: 'env-9', registrySnapshot: { providers: [{ secretRef: 'vault:SHOULD_NOT_LEAK' }] } }],
      } },
    }];
    tables.workflow_revisions = [{ owner_user_id: 'learner', workflow_id: 'shared-template', revision: 1, definition_hash: hash, definition: root }];
    tables.learning_attempts=[{id:'attempt',user_id:'learner',attempt_number:2,submitted_at:'2026-01-01T00:00:00Z'}];
    tables.performance_results = [{ id: 'result', attempt_id: 'attempt', outcome: 'pending', feedback: { code: 'manual_review_required' } }];
    const rpc = vi.fn(async (name: string, args: Row) => name === 'record_conversation_assignment_attempt'
      ? { data: [{ attempt_id: 'attempt', result_id: 'result', outcome: 'pending', duplicate: false }], error: null, args }
      : unexpected(name));
    mocks.server.mockReturnValue({ from: query, rpc });

    const result = await call('submit-assignment', { idempotencyKey: 'workflow-attempt', response: { kind: 'workflow', runId } });
    expect(result.status).toBe(200);
    const args = (rpc.mock.calls[0]?.[1] ?? {}) as Row;
    const persisted = args.p_response as Row;
    const snapshot = persisted.workflowSnapshot as Row;
    expect(snapshot).toMatchObject({ workflowId: 'shared-template', revision: 1, definitionHash: hash, name: 'Root workflow' });
    expect(snapshot.references).toHaveLength(2);
    expect((snapshot.references as Row[])[0]).toMatchObject({
      workflowId: 'child', revision: 2, name: 'Child workflow', environmentRef: 'local',
      definition: expect.objectContaining({ variables: { apiKey: '[REDACTED]' } }),
    });
    expect((snapshot.references as Row[])[1]).toMatchObject({ workflowId: 'grand', revision: 1, name: 'Grand workflow', environmentRef: 'remote' });
    expect((snapshot.references as Row[])[0]).not.toHaveProperty('graphPath');
    expect(snapshot).not.toHaveProperty('environments');
    expect(JSON.stringify(result.body)).not.toContain('SHOULD_NOT_LEAK');
    expect(JSON.stringify(result.body)).not.toContain('sk-child');
  });
  it('rejects a successful Workflow submission whose expected frozen closure is missing without writing an Attempt', async () => {
    const runId = '10000000-0000-4000-8000-000000000002';
    const hash = 'root-hash';
    const root = { schemaVersion: '2.0', workflowId: 'shared-template', revision: 1, name: 'Root workflow', nodes: [{ id: 'call-child', type: 'core.subgraph', config: { workflowRef: { workflowId: 'child', revision: 2 }, environmentRef: 'local' } }] };
    tables.course_assignments[0] = { id: 'task', course_id: 'course', mode: 'workflow', workflow_template_id: 'shared-template' };
    tables.user_assignment_states = [{ user_id: 'learner', course_id: 'course', assignment_id: 'task', status: 'started' }];
    tables.workflow_live_runs = [{
      run_id: runId, owner_user_id: 'learner', workflow_id: 'shared-template', revision: 1, mode: 'live', status: 'success',
      definition_hash: hash, environment_ref: 'local', launch_context: { courseId: 'course', assignmentId: 'task', workflowTemplateId: 'shared-template' },
      registry_snapshot: {},
    }];
    tables.workflow_revisions = [{ owner_user_id: 'learner', workflow_id: 'shared-template', revision: 1, definition_hash: hash, definition: root }];
    const rpc = vi.fn();
    mocks.server.mockReturnValue({ from: query, rpc });

    const result = await call('submit-assignment', { idempotencyKey: 'workflow-attempt', response: { kind: 'workflow', runId } });
    expect(result).toMatchObject({ status: 409, body: { error: { code: 'assignment_workflow_snapshot_unavailable' } } });
    expect(rpc).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });
  it('returns the already frozen snapshot on retry without requiring the run to remain in history', async () => {
    const runId = '10000000-0000-4000-8000-000000000002';
    const workflowSnapshot = { workflowId: 'shared-template', revision: 1, definitionHash: 'hash-1', name: 'Frozen' };
    tables.learning_attempts = [{ id: 'attempt', user_id: 'learner', course_id: 'course', assignment_id: 'task', action_run_id: null,
      idempotency_key: 'saved-key', response: { kind: 'workflow', runId, workflowSnapshot, submissionMode: 'conversation' } }];
    tables.performance_results = [{ id: 'result', attempt_id: 'attempt', outcome: 'pending', feedback: {} }];
    const result = await call('submit-assignment', { idempotencyKey: 'saved-key', response: { kind: 'workflow', runId, workflowSnapshot: { ...workflowSnapshot, revision: 99 } } });
    expect(result).toMatchObject({ status: 200, body: { duplicate: true, response: { runId, workflowSnapshot } } });
    expect(writes).toEqual([]);
  });
  it.each(['unpublished','foreign assignment','foreign coverage'])('rejects %s without writes',async invalid => {
    if(invalid==='unpublished')tables.courses[0].lifecycle='draft';
    if(invalid==='foreign assignment')tables.course_assignments[0].course_id='other';
    if(invalid==='foreign coverage')tables.curriculum_coverages=[];
    expect((await call('start-assignment')).status).toBe(invalid==='foreign coverage'?403:404);
    expect(writes).toEqual([]);
  });
  it('returns an exact saved conversation submission before checking an archived attachment without ActionRun',async()=>{
    tables.learning_attempts=[{id:'attempt',user_id:'learner',course_id:'course',assignment_id:'task',action_run_id:null,idempotency_key:'saved-key',response:{kind:'answer',text:'Response',attachmentSourceIds:['10000000-0000-4000-8000-000000000002'],submissionMode:'conversation'}}];
    tables.performance_results=[{id:'result',attempt_id:'attempt',version:1,outcome:'pending',evaluator_kind:'manual',feedback:{message:'Saved manual result'}}];
    const body={conversation:true,idempotencyKey:'saved-key',response:{kind:'answer',text:'Response',attachmentSourceIds:['10000000-0000-4000-8000-000000000002']}};
    expect(await call('submit-assignment',body)).toMatchObject({status:200,body:{duplicate:true,attemptId:'attempt',outcome:'pending'}});
    expect(writes).toEqual([]);
    expect((await call('submit-assignment',{...body,conversation:false})).status).toBe(200);
    expect((await call('submit-assignment',{...body,evaluator:'teacher'})).status).toBe(200);
    expect(await call('submit-assignment',{...body,evaluator:'ai'})).toMatchObject(browserAI
      ? {status:410,body:{error:{code:'CLOUD_EVALUATION_DISABLED'}}}
      : {status:409,body:{error:{code:'assignment_idempotency_conflict'}}});
    expect((await call('submit-assignment',{...body,response:{...body.response,requestedEvaluator:'teacher'}})).status).toBe(400);
    tables.courses[0].revision='v2';
    tables.course_assignments=[];
    expect((await call('submit-assignment',{...body,courseRevision:'v2'})).status).toBe(409);
    expect((await call('submit-assignment',{...body,courseRevision:undefined})).status).toBe(200);
    expect((await call('submit-assignment',body)).status).toBe(200);
    tables.courses[0].course_type="personal";
    expect((await call('submit-assignment',body)).body).toEqual({
      historyOnly:true,status:"history_only",duplicate:true,attemptId:"attempt",resultId:"result",
    });
    expect(writes).toEqual([]);
  });
  it('returns a saved Action response despite later execution changes without another write', async () => {
    tables.learning_attempts = [{ id: 'attempt', user_id: 'learner', course_id: 'course', assignment_id: 'task', action_run_id: 'run', idempotency_key: 'saved-key', response: { kind: 'answer', text: 'Response' } }];
    const identity = {attempt_id:'attempt',user_id:'learner',course_id:'course',assignment_id:'task'};
    tables.performance_results = [{ ...identity, id: 'result', version: 1, outcome: 'pending', evaluator_kind:'manual', feedback: { message: 'Saved review' } }];
    mocks.actionRun.mockRejectedValue(new Error('Action archived'));
    const result = await call('submit-assignment', { actionRunId: 'run', idempotencyKey: 'saved-key', response: { kind: 'answer', text: 'Response' } });
    expect(result).toMatchObject({ status: 200, body: { duplicate: true, attemptId: 'attempt', resultId: 'result' } });
    expect(writes).toEqual([]);
    expect((await call('submit-assignment', { actionRunId: 'other', idempotencyKey: 'saved-key', response: { kind: 'answer', text: 'Response' } })).status).toBe(409);
    const body={actionRunId:'run',idempotencyKey:'saved-key',response:{kind:'answer',text:'Response'}};
    // The final teacher review after a handoff does not change the original choice.
    tables.performance_results[0].evaluator_kind='ai';
    tables.performance_results.push({...identity,id:'final',version:2,outcome:'passed',evaluator_kind:'manual'});
    expect(await call('submit-assignment',body)).toMatchObject({status:409,body:{error:{code:'assignment_idempotency_conflict'}}});
    if(!browserAI)expect(await call('submit-assignment',{...body,evaluator:'ai'})).toMatchObject({
      status:200,body:{duplicate:true,resultId:'final',outcome:'passed',evaluatorKind:'manual'},
    });
    tables.performance_results=[{...identity,id:'rule',version:1,outcome:'passed',evaluator_kind:'rule'}];
    expect(await call('submit-assignment',body)).toMatchObject({status:409,body:{error:{code:'assignment_evaluator_unverified'}}});
    tables.learning_attempts[0].response={...body.response,requestedEvaluator:'teacher'};
    expect(await call('submit-assignment',body)).toMatchObject({status:200,body:{duplicate:true,resultId:'rule'}});
    expect((await call('submit-assignment',{...body,evaluator:'ai'})).status).toBe(browserAI?410:409);
    expect(writes).toEqual([]);
  });
  it('raises a verified Action target to practicing without resetting the accepted aggregate', async () => {
    tables.user_knowledge_states = [];
    tables.knowledge_nodes = [{ id: 'node', status: 'active' }];
    tables.user_assignment_states = [{ user_id: 'learner', course_id: 'course', assignment_id: 'task', status: 'accepted' }];
    mocks.actionRun.mockResolvedValue({ id: 'run', status: 'in_progress', activeRouteVersionId:'version', execution_snapshot: { targetId: 'node',routeVersionId:'version' } });
    const rpc = vi.fn(actionStart);
    mocks.server.mockReturnValue({ from: query, rpc });
    expect((await call('start-assignment', { actionRunId: 'run' })).status).toBe(200);
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith('start_practice',{
      p_actor:'learner',p_course:'course',p_task:'task',p_repeat:null,p_revision:'v1',p_run:'run',p_route:'version',
    });
    expect(writes).not.toContain('user_course_states');
    expect(writes).not.toContain('user_knowledge_states');
    expect(writes).not.toContain('user_assignment_states');
    expect(tables.user_assignment_states[0].status).toBe('accepted');
    mocks.actionRun.mockResolvedValue({ id: 'run', status: 'in_progress', activeRouteVersionId:'next', execution_snapshot: { targetId: 'node',routeVersionId:'version' } });
    for(const activeRouteVersionId of [undefined,'version'])
      expect((await call('start-assignment', { actionRunId: 'run',activeRouteVersionId })).status).toBe(409);
    expect(rpc).toHaveBeenCalledOnce();
    expect((await call('start-assignment', { actionRunId: 'run',activeRouteVersionId:'next' })).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith('start_practice', expect.objectContaining({p_run:'run',p_route:'next'}));
  });
  it('uses verified execution reachability for additional Assignment coverage and still raises practicing through the policy',async()=>{
    tables.assignment_coverages.push({course_id:'course',assignment_id:'task',node_id:'B'});
    tables.knowledge_nodes=[{id:'node',status:'active'},{id:'B',status:'active'}];tables.user_knowledge_states=[];
    mocks.actionRun.mockResolvedValue({id:'run',status:'in_progress',activeRouteVersionId:'version',execution_snapshot:{targetId:'node',routeVersionId:'version'},executionReachableNodeIds:['B']});
    const rpc=vi.fn(actionStart);
    mocks.server.mockReturnValue({from:query,rpc});
    expect((await call('start-assignment',{actionRunId:'run'})).status).toBe(200);
    expect(tables.user_knowledge_states).toEqual([]);expect(writes).not.toContain('user_knowledge_states');
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith('start_practice',{
      p_actor:'learner',p_course:'course',p_task:'task',p_repeat:null,p_revision:'v1',p_run:'run',p_route:'version',
    });
  });
  it('records an AI-addressed pending result and ignores browser-supplied outcome fields', async () => {
    writes=[];
    tables={knowledge_nodes:[{id:'node',status:'active'}],courses:[{id:'course',lifecycle:'published',revision:'v1'}],
      course_assignments:[{id:'task',course_id:'course',mode:'instruction',experience:{type:'answer'},acceptance_criteria:['有证据']}],
      assignment_coverages:[{course_id:'course',assignment_id:'task',node_id:'node'}],
      curriculum_coverages:[{course_id:'course',node_id:'node'}],
      user_knowledge_states:[{user_id:'learner',node_id:'node',status:'learned'}],
      user_assignment_states:[{user_id:'learner',course_id:'course',assignment_id:'task',status:'started'}],
      learning_attempts:[{id:'attempt',user_id:'learner',attempt_number:1,submitted_at:'2026-01-01T00:00:00Z'}],
      performance_results:[{id:'result',outcome:'pending',feedback:{code:'ai_evaluation_pending',requestedEvaluator:'ai'},evaluator_kind:'ai'}]};
    mocks.user.mockResolvedValue({user:{id:'learner'},client:{from:query}});
    const rpc=vi.fn(async (name:string,args:Row)=>name==='record_conversation_assignment_attempt'
      ? {data:[{attempt_id:'attempt',result_id:'result',outcome:'pending',duplicate:false}],error:null,args}
      : unexpected(name));
    mocks.server.mockReturnValue({from:query,rpc});
    const result=await call('submit-assignment',{idempotencyKey:'abcdefgh',evaluator:'ai',outcome:'passed',accepted:true,
      feedback:{code:'ai_evaluation_passed'},response:{kind:'answer',text:'只写了一半'}});
    if (browserAI) {
      expect(result).toMatchObject({status:410,body:{error:{code:'CLOUD_EVALUATION_DISABLED'}}});
      expect(rpc).not.toHaveBeenCalled();
      expect(writes).toEqual([]);
      return;
    }
    expect(result).toMatchObject({status:200,body:{outcome:'pending',accepted:false}});
    const args=(rpc.mock.calls.find(call=>call[0]==='record_conversation_assignment_attempt')?.[1]??{}) as Row;
    expect(args).toMatchObject({p_revision:'v1',p_outcome:'pending',p_evaluator_kind:'ai',p_feedback:{code:'ai_evaluation_pending',requestedEvaluator:'ai'}});
    expect(args.p_feedback).toMatchObject({message:'提交已保存，等待 AI 评价。'});
    expect(args.p_response).toMatchObject({requestedEvaluator:'ai'});
    expect(args.p_response).not.toHaveProperty('outcome');
    expect(args.p_response).not.toHaveProperty('accepted');
  });
  it('does not waive other covered Knowledge readiness for an Action target', async () => {
    tables.assignment_coverages.push({ course_id: 'course', assignment_id: 'task', node_id: 'other' });
    tables.knowledge_nodes = [{ id: 'node', status: 'active' }, { id: 'other', status: 'active' }];
    tables.user_knowledge_states = [];
    mocks.actionRun.mockResolvedValue({ id: 'run', status: 'in_progress', execution_snapshot: { targetId: 'node' } });
    expect((await call('start-assignment', { actionRunId: 'run' })).status).toBe(403);
    expect(writes).toEqual([]);
  });
});

it.each(['failed','pending','passed'])('a completed %s ActionRun does not report acceptance from execution alone',async()=>{
  tables={knowledge_nodes:[{id:'node',status:'active'}],courses:[{id:'course',lifecycle:'published'}],course_assignments:[{id:'task',course_id:'course'}],assignment_coverages:[],assignment_dependencies:[]};
  mocks.user.mockResolvedValue({user:{id:'learner'},client:{from:query}});mocks.server.mockReturnValue({from:query});
  mocks.actionRun.mockResolvedValue({id:'run',status:'completed',execution_snapshot:{targetId:'node'}});
  expect(await call('start-assignment',{actionRunId:'run'})).toMatchObject({status:200,body:{status:'completed'}});
});
it('explicitly repeats the latest standalone attempt without a fake Run or capability write',async()=>{
  writes=[];tables={knowledge_nodes:[{id:'node',status:'active'}],courses:[{id:'course',lifecycle:'published',revision:'v1'}],course_assignments:[{id:'task',course_id:'course'}],assignment_coverages:[{course_id:'course',assignment_id:'task',node_id:'node'}],curriculum_coverages:[{course_id:'course',node_id:'node'}],user_knowledge_states:[{user_id:'learner',node_id:'node',status:'learned'}],user_assignment_states:[{user_id:'learner',course_id:'course',assignment_id:'task',status:'accepted'}],learning_attempts:[{id:'old',user_id:'learner',course_id:'course',assignment_id:'task',action_run_id:null}]};
  mocks.user.mockResolvedValue({user:{id:'learner'},client:{from:query}});
  const rpc=vi.fn(async(name:string,args:Row)=>{
    expect(name).toBe('start_practice');
    expect(args).toEqual({p_actor:'learner',p_course:'course',p_task:'task',p_repeat:'old',p_revision:'v1',p_run:null,p_route:null});
    return {data:[],error:null};
  });
  mocks.server.mockReturnValue({from:query,rpc});
  expect(await call('start-assignment',{repeatAttemptId:'old'})).toMatchObject({status:200,body:{status:'started'}});
  expect(rpc).toHaveBeenCalledOnce();
  expect(writes).toEqual([]);expect(tables.learning_attempts[0].id).toBe('old');
  expect((await call('start-assignment',{repeatAttemptId:'foreign'})).status).toBe(409);
});

it('opening Material records activity membership without writing formal capability',async()=>{
 writes=[];tables={courses:[{id:'course',lifecycle:'published',course_type:'standard',class_scoped:false,revision:'v1'}],knowledge_nodes:[{id:'node',status:'active'}],curriculum_coverages:[{course_id:'course',node_id:'node'}],materials:[{id:'material',course_id:'course'}],material_knowledge_coverages:[{course_id:'course',material_id:'material',node_id:'node'}]};
 mocks.user.mockResolvedValue({user:{id:'learner'},client:{from:query}});
 mocks.server.mockReturnValue({from:query,rpc:(name:string,args:Row)=>{
   if(name==='platform_course_editions')return {data:[],error:null};
   expect(name).toBe('record_course_activity');
   expect(args).toEqual({p_actor:'learner',p_course:'course',p_revision:'v1',p_operation:'open',
     p_activity_version:'none',p_material:'material',p_node:'node',p_segment:'page-a',p_lesson:null,p_viewed:null});
   writes.push('rpc:'+name);
   return {data:{isActive:true,activityVersion:'confirmed',changed:true},error:null};
 }});
 if(process.env.EDUFLOW_PLAN_C_PREVIEW)
   expect((await call('start-material',{materialId:'material',nodeId:'node'})).status).toBe(409);
 expect(await call('start-material',{materialId:'material',nodeId:'node',segmentId:'page-a',revision:'v1',activityVersion:'none'})).toMatchObject({status:200,body:{status:'learning',activityVersion:'confirmed',changed:true}});
 expect((await call('start-material',{materialId:'material',nodeId:'node',segmentId:'',revision:'v1'})).status).toBe(400);
 expect((await call('start-material',{materialId:'material',nodeId:'node',revision:'v0'})).status).toBe(409);
 expect(writes).toEqual(['rpc:record_course_activity']);
});

describe('Assignment Attempt withdrawal endpoint', () => {
  beforeEach(() => {
    writes=[];
    tables={knowledge_nodes:[{id:'node',status:'active'}],courses:[{id:'course',lifecycle:'published'}],course_assignments:[{id:'task',course_id:'course'}],assignment_coverages:[{course_id:'course',assignment_id:'task',node_id:'node'}],user_assignment_states:[{user_id:'learner',course_id:'course',assignment_id:'task',status:'needs_revision'}]};
    mocks.user.mockResolvedValue({user:{id:'learner'},client:{from:query}});
  });
  it('rejects another learner\'s Attempt before calling the withdrawal RPC', async () => {
    tables.learning_attempts=[{id:'attempt',user_id:'someone-else',course_id:'course',assignment_id:'task'}];
    const rpc=vi.fn();
    mocks.server.mockReturnValue({from:query,rpc});
    const result=await call('withdraw-attempt',{attemptId:'attempt',source:'panel'});
    expect(result.status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('validates the learner, source and Attempt server-side and delegates the transaction', async () => {
    tables.learning_attempts=[{id:'attempt',user_id:'learner',course_id:'course',assignment_id:'task'}];
    const rpc=vi.fn(async(name:string,args:Row)=>name==='withdraw_learning_attempt'
      ? {data:[{attempt_id:'attempt',course_id:'course',assignment_id:'task',already_withdrawn:false,restored_status:'started'}],error:null,args}
      : unexpected(name));
    mocks.server.mockReturnValue({from:query,rpc});
    const result=await call('withdraw-attempt',{attemptId:'attempt',source:'panel'});
    expect(result).toMatchObject({status:200,body:{withdrawn:true,alreadyWithdrawn:false,restoredStatus:'started'}});
    expect(rpc).toHaveBeenCalledWith('withdraw_learning_attempt',{p_user_id:'learner',p_attempt_id:'attempt',p_source:'panel'});
    expect(writes).toEqual([]);
  });
  it('is idempotent for the same Attempt and never withdraws twice', async () => {
    tables.learning_attempts=[{id:'attempt',user_id:'learner',course_id:'course',assignment_id:'task'}];
    const rpc=vi.fn(async(name:string)=>name==='withdraw_learning_attempt'
      ? {data:[{attempt_id:'attempt',course_id:'course',assignment_id:'task',already_withdrawn:true,restored_status:null}],error:null}
      : unexpected(name));
    mocks.server.mockReturnValue({from:query,rpc});
    expect(await call('withdraw-attempt',{attemptId:'attempt',source:'assistant'})).toMatchObject({status:200,body:{alreadyWithdrawn:true}});
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it('rejects an unknown withdrawal source', async () => {
    tables.learning_attempts=[{id:'attempt',user_id:'learner',course_id:'course',assignment_id:'task'}];
    const rpc=vi.fn();
    mocks.server.mockReturnValue({from:query,rpc});
    expect((await call('withdraw-attempt',{attemptId:'attempt',source:'browser'})).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('Teacher review queue frozen snapshots', () => {
  const submittedAt = '2026-11-21T16:26:08.390271+00:00';
  const attemptId = '11111111-1111-4111-8111-111111111111';
  const newerAttemptId = '22222222-2222-4222-8222-222222222222';
  const actionAttemptId = '33333333-3333-4333-8333-333333333333';
  const actionAnswerId = '44444444-4444-4444-8444-444444444444';
  const workflowAttempt = () => ({
    id: attemptId, user_id: 'learner', course_id: 'course', assignment_id: 'task', action_run_id: null,
    attempt_number: 1, submitted_at: submittedAt, withdrawn_at: null,
    response: { kind: 'workflow', runId: 'run', submissionMode: 'conversation', workflowSnapshot: {
      workflowId: 'workflow', name: 'Frozen workflow', revision: 3, definitionHash: 'definition-hash',
      definition: { name: 'Frozen workflow', nodes: [{ id: 'start' }], variables: { clientSecret: 'sk-live-definition' } },
      references: [{
        workflowId: 'child', revision: 2, name: 'Frozen child', environmentRef: 'local', definitionHash: 'child-hash',
        definition: { workflowId: 'child', revision: 2, name: 'Frozen child', nodes: [{ id: 'inner' }], variables: { apiKey: 'sk-live-child' } },
        graphPath: ['call'], registrySnapshot: { credential: 'SHOULD_NOT_LEAK' },
      }],
      output: { answer: 42, longText: 'L'.repeat(5000), nested: { apiKey: 'sk-live-output' } },
    } },
  });
  beforeEach(() => {
    writes = [];
    mocks.user.mockReset();
    mocks.server.mockReset();
    tables = {
      profiles: [{ id: 'teacher', role: 'teacher' }],
      courses: [{id:'course',course_type:'standard',lifecycle:'published'}],
      user_assignment_states: [{ user_id: 'learner', course_id: 'course', assignment_id: 'task', status: 'submitted', submitted_at: submittedAt }],
      learning_attempts: [workflowAttempt()],
      performance_results:[{id:'selected-result',attempt_id:attemptId,outcome:'pending',version:1}],
    };
    mocks.user.mockResolvedValue({ user: { id: 'teacher' }, client: { from: query } });
    tables.reviewable = [{course_id:'course'}];
    mocks.server.mockReturnValue({ from: query, rpc(name:string,args:Row) {
      if(name==='practice_review_courses'){
        expect(args).toEqual({p_reviewer:'teacher'});
        return query('reviewable');
      }
      if(name==='review_submission_basis'){
        expect(args).toEqual({p_reviewer:'teacher',p_attempts:expect.any(Array)});
        const ids=args.p_attempts as string[];
        const basis=tables.learning_attempts.filter(row=>ids.includes(String(row.id)) && !row.withdrawn_at &&
          tables.reviewable.some(scope=>scope.course_id===row.course_id));
        return query(name,basis.map(row=>({attempt_id:row.id,title:'Frozen practice',criteria:row.missingTerms?[]:[{rubric:"Original"}],
          changed:false,available:!row.missingTerms,revision:'release-1',brief:{description:'Original brief'}})));
      }
      return unexpected(name);
    } });
  });

  it('keeps the queue bounded to identity metadata instead of frozen definitions or output', async () => {
    const result = await callGet();
    expect(result.status).toBe(200);
    const submission = (result.body as { submissions: Array<{ response: Row }> }).submissions[0];
    expect(submission.response).toMatchObject({
      kind: 'workflow', runId: 'run',
      workflowSnapshot: { workflowId: 'workflow', name: 'Frozen workflow', revision: 3, definitionHash: 'definition-hash' },
    });
    expect(submission.response.workflowSnapshot).not.toHaveProperty('definition');
    expect(submission.response.workflowSnapshot).not.toHaveProperty('output');
    expect(submission.response.workflowSnapshot).not.toHaveProperty('references');
    expect(JSON.stringify(result.body)).not.toContain('L'.repeat(100));
    expect(JSON.stringify(result.body)).not.toContain('SHOULD_NOT_LEAK');
  });

  it('preserves legacy answer and snapshot-free workflow responses in the queue', async () => {
    tables.user_assignment_states = [];
    tables.learning_attempts = [
      { id: actionAnswerId, user_id: 'learner', course_id: 'course', assignment_id: 'task', action_run_id: 'run-answer', attempt_number: 1, response: { kind: 'answer', text: 'Legacy answer' } },
      { id: 'action-workflow', user_id: 'learner', course_id: 'course', assignment_id: 'task', action_run_id: 'run-workflow', attempt_number: 1, response: { kind: 'workflow', runId: 'run-without-snapshot' } },
    ];
    tables.performance_results = [
      { id: 'result-answer', attempt_id: actionAnswerId, outcome: 'pending', version: 1, evaluated_at: submittedAt },
      { id: 'result-workflow', attempt_id: 'action-workflow', outcome: 'pending', version: 1, evaluated_at: submittedAt },
    ];
    const result = await callGet();
    expect(result.status).toBe(200);
    const submissions=(result.body as {submissions:Row[]}).submissions;
    expect(submissions).toEqual(expect.arrayContaining([
      expect.objectContaining({attemptId:actionAnswerId,actionRunId:'run-answer',resultId:'result-answer'}),
      expect.objectContaining({response:{kind:'workflow',runId:'run-without-snapshot'}}),
    ]));
    expect(JSON.stringify(submissions)).not.toContain('Legacy answer');
    expect((await callGet({reviewAttemptId:actionAnswerId})).body).toMatchObject({submission:{response:{kind:'answer',text:'Legacy answer'}}});
  });

  it('returns the complete frozen definition and output for one queue-visible Attempt', async () => {
    tables.workflow_revisions = [{ owner_user_id: 'learner', workflow_id: 'workflow', revision: 3, definition: { name: 'Mutable current workflow' } }];
    tables.workflow_live_runs = [{ run_id: 'run', owner_user_id: 'learner', output: { summary: 'Mutable current output' } }];
    const result = await callGet({ reviewAttemptId: attemptId });
    expect(result.status).toBe(200);
    const submission = (result.body as { submission: { response: Row } }).submission;
    expect(submission.response).toMatchObject({ kind: 'workflow', runId: 'run' });
    const snapshot = submission.response.workflowSnapshot as Row;
    expect(snapshot).toMatchObject({ workflowId: 'workflow', name: 'Frozen workflow', revision: 3, definitionHash: 'definition-hash' });
    expect(snapshot.output).toMatchObject({ answer: 42, nested: { apiKey: '[REDACTED]' } });
    expect(typeof snapshot.output).toBe('object');
    expect(typeof snapshot.definition).toBe('object');
    expect((snapshot.output as Row).longText).toHaveLength(5000);
    expect(snapshot.definition).toMatchObject({ name: 'Frozen workflow', nodes: [{ id: 'start' }], variables: { clientSecret: '[REDACTED]' } });
    expect(snapshot.references).toEqual([{
      workflowId: 'child', revision: 2, name: 'Frozen child', environmentRef: 'local', definitionHash: 'child-hash',
      definition: expect.objectContaining({ workflowId: 'child', variables: { apiKey: '[REDACTED]' } }),
    }]);
    expect((snapshot.references as Row[])[0]).not.toHaveProperty('graphPath');
    expect((snapshot.references as Row[])[0]).not.toHaveProperty('registrySnapshot');
    expect(JSON.stringify(result.body)).not.toContain('sk-live');
    expect(JSON.stringify(result.body)).not.toContain('SHOULD_NOT_LEAK');
  });

  it('keeps incomplete original terms readable and blocks a decision with no basis',async()=>{
    tables.learning_attempts[0].missingTerms=true;
    const unavailable={current:true,canGrade:false,canSupplement:false,missing:['原验收标准']};
    expect(await callGet()).toMatchObject({status:200,body:{submissions:[{review:unavailable}]}});
    expect(await callGet({reviewAttemptId:attemptId})).toMatchObject({status:200,body:{submission:{
      review:unavailable,response:{kind:'workflow'},criteria:[],
    }}});
    expect((await call('review-personal-goal',{attemptId,judgments:[{rubric:'Replacement',passed:true,evidence:'Changed'}]})).status).toBe(409);
    expect(writes).toEqual([]);
  });

  it('removes a recorded standard from supplemental choices for its exact result and version',async()=>{
    tables.user_assignment_states[0].status='needs_revision';
    tables.performance_results[0].outcome='failed';
    tables.assignment_coverages=[{course_id:'course',assignment_id:'task',node_id:'node'}];
    tables.mastery_criteria=[{id:'standard',version:2,title:'Sample',knowledge_id:'node',status:'active'}];
    tables.work_standard_proofs=[
      {result_id:'other-result',criterion_id:'standard',criterion_version:2,evidence_location:'Other'},
      {result_id:'selected-result',criterion_id:'standard',criterion_version:1,evidence_location:'Previous'},
    ];
    const read=()=>callGet({reviewAttemptId:attemptId});
    expect(await read()).toMatchObject({status:200,body:{submission:{review:{canSupplement:true},standards:[{version:2}]}}});
    tables.work_standard_proofs.push({result_id:'selected-result',criterion_id:'standard',criterion_version:2,evidence_location:'Selected line'});
    const queue=await callGet();
    expect(queue).toMatchObject({status:200,body:{submissions:[{review:{canSupplement:false},standards:[]}]}});
    expect(JSON.stringify(queue)).not.toContain('Selected line');
    expect(await read()).toMatchObject({status:200,body:{submission:{
      review:{canSupplement:false},standards:[],recordedProofs:[{version:2,location:'Selected line'}],
    }}});
    tables.reviewable=[];
    expect((await read()).status).toBe(404);
    expect(writes).toEqual([]);
  });

  it('grants just the frozen private attempt and removes it from both views on reassignment',async()=>{
    tables.reviewable=[];
    tables.pending_private_workflow_reviews=[{reviewer_id:'teacher',attempt_id:attemptId,user_id:'learner',course_id:'course',
      assignment_id:'task',attempt_number:1,submitted_at:submittedAt,assignment_title:'Frozen invite',current_receipt:true,
      criteria:[{rubric:'Original'}],standards:[]}];
    const entry={attemptId,assignmentTitle:'Frozen invite',review:{scope:'invitation',current:true,canGrade:true}};
    expect(await callGet()).toMatchObject({status:200,body:{submissions:[]}});
    expect(await callGet({scope:'invited'})).toMatchObject({status:200,body:{submissions:[entry]}});
    const read=await callGet({reviewAttemptId:attemptId});
    expect(read).toMatchObject({status:200,body:{submission:entry}});
    expect((read.body as {submission:Row}).submission).not.toHaveProperty('brief');
    tables.pending_private_workflow_reviews[0].current_receipt=false;
    const old={attemptId,review:{scope:'invitation',current:false,canGrade:false,canSupplement:false}};
    expect(await callGet({scope:'invited'})).toMatchObject({status:200,body:{submissions:[old]}});
    expect(await callGet({reviewAttemptId:attemptId})).toMatchObject({status:200,body:{submission:old}});
    expect((await call('review-personal-goal',{attemptId})).status).toBe(409);
    tables.pending_private_workflow_reviews[0].reviewer_id='another';
    expect(await callGet({scope:'invited'})).toMatchObject({status:200,body:{submissions:[]}});
    expect((await callGet({reviewAttemptId:attemptId})).status).toBe(404);
    expect(writes).toEqual([]);
  });

  it('allows admins to read the same queue-visible Attempt', async () => {
    tables.profiles = [{ id: 'teacher', role: 'admin' }];
    expect((await callGet({ reviewAttemptId: attemptId })).status).toBe(200);
  });

  it.each(['teacher','admin'])('honors removal from the review scope for %s', async role => {
    tables.profiles = [{ id: 'teacher', role }];
    tables.reviewable = [];
    const detail = await callGet({reviewAttemptId:attemptId});
    expect(detail.status).toBe(404);
    const queue=await callGet();
    expect(queue.status).toBe(200);
    expect((queue.body as {submissions:Row[]}).submissions).toHaveLength(0);
    expect(writes).toEqual([]);
  });

  it('rejects a non-teacher before reading any Attempt', async () => {
    tables.profiles = [{ id: 'teacher', role: 'student' }];
    mocks.server.mockClear();
    const result = await callGet({ reviewAttemptId: attemptId });
    expect(result.status).toBe(403);
  });

  it('rejects malformed Attempt identities before the role or database lookup', async () => {
    mocks.server.mockClear();
    const result = await callGet({ reviewAttemptId: 'not-a-uuid' });
    expect(result.status).toBe(400);
    expect(mocks.server).not.toHaveBeenCalled();
  });

  it('rejects withdrawn, non-queue-visible, and failed review Attempts', async () => {
    const read=()=>callGet({reviewAttemptId:attemptId});
    tables.learning_attempts[0].withdrawn_at = submittedAt;
    const audit=await read();
    expect(audit).toEqual({status:200,body:{submission:{attemptId,submittedAt,withdrawnAt:submittedAt}}});
    tables.reviewable=[];
    expect((await read()).status).toBe(404);
    tables.reviewable=[{course_id:'course'}];
    tables.learning_attempts[0].withdrawn_at = null;
    tables.user_assignment_states = [];
    const verifyHistory=async()=>{
      const result=await read();
      expect(result).toMatchObject({status:200,body:{submission:{
        attemptId,courseRevision:'release-1',readOnlyReason:'此版本仅供查阅。',
        review:{current:false,canGrade:false,canSupplement:false}
      }}});
      tables.reviewable=[];
      expect((await read()).status).toBe(404);
      tables.reviewable=[{course_id:'course'}];
    };
    await verifyHistory();
    tables.user_assignment_states = [{ user_id: 'learner', course_id: 'course', assignment_id: 'task', status: 'submitted', submitted_at: submittedAt }];
    tables.learning_attempts.push({ ...workflowAttempt(), id: newerAttemptId, attempt_number: 2 });
    await verifyHistory();
    tables.learning_attempts = [{ ...workflowAttempt(), id: actionAttemptId, action_run_id: 'run-action', response: { kind: 'workflow', runId: 'run' } }];
    tables.performance_results = [{ attempt_id: actionAttemptId, outcome: 'failed', version: 2 }, { attempt_id: actionAttemptId, outcome: 'pending', version: 1 }];
    expect(await callGet({ reviewAttemptId: actionAttemptId })).toMatchObject({status:200,body:{submission:{
      status:'needs_revision',actionRunId:'run-action',review:{scope:'action',canGrade:false,canSupplement:false}
    }}});
    tables.reviewable=[];
    expect((await callGet({reviewAttemptId:actionAttemptId})).status).toBe(404);
    expect(writes).toEqual([]);
  });

  it('keeps legacy Action answer submissions readable through the on-demand endpoint', async () => {
    tables.user_assignment_states = [];
    tables.learning_attempts = [{ id: actionAnswerId, user_id: 'learner', course_id: 'course', assignment_id: 'task', action_run_id: 'run-action', attempt_number: 1, submitted_at: submittedAt, withdrawn_at: null, response: { kind: 'answer', text: 'Legacy answer' } }];
    tables.performance_results = [{ attempt_id: actionAnswerId, outcome: 'pending', version: 1 }];
    const result = await callGet({ reviewAttemptId: actionAnswerId });
    expect(result.status).toBe(200);
    expect((result.body as { submission: { response: Row } }).submission.response).toEqual({ kind: 'answer', text: 'Legacy answer' });
  });

  it('keeps a legacy snapshot without references readable through the on-demand endpoint', async () => {
    tables.user_assignment_states = [];
    const legacySnapshot = { workflowId: 'workflow', name: 'Legacy frozen', revision: 1, definitionHash: 'legacy-hash', definition: { name: 'Legacy frozen', nodes: [] }, output: { answer: 1 } };
    tables.learning_attempts = [{ id: actionAttemptId, user_id: 'learner', course_id: 'course', assignment_id: 'task', action_run_id: 'run-action', attempt_number: 1, submitted_at: submittedAt, withdrawn_at: null, response: { kind: 'workflow', runId: 'run', workflowSnapshot: legacySnapshot } }];
    tables.performance_results = [{ attempt_id: actionAttemptId, outcome: 'pending', version: 1 }];
    const result = await callGet({ reviewAttemptId: actionAttemptId });
    expect(result.status).toBe(200);
    const response = (result.body as { submission: { response: Row } }).submission.response;
    expect(response).toMatchObject({ kind: 'workflow', runId: 'run', workflowSnapshot: legacySnapshot });
    expect((response.workflowSnapshot as Row)).not.toHaveProperty('references');
  });
});
