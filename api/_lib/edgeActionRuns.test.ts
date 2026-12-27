import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { RoutePlanningInput } from '../../src/shared/learning/routePlanning';
const mocks = vi.hoisted(() => ({ route: vi.fn(), version: vi.fn(), origin:vi.fn(), micro: vi.fn() }));
vi.mock('./routePlanning.js', () => ({ readRouteInput: mocks.route, readActiveVersion: mocks.version, readVersion:mocks.origin }));
vi.mock('./courseMembership.js', () => ({ requirePublishedCourse: vi.fn(), requireMicroTeachingEligibility: mocks.micro }));
import { requireActionExecution } from './edgeActionRuns';
type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let input: RoutePlanningInput;
const client = { from(table: string) {
  let rows = tables[table] ?? []; let single = false;
  const query = {
    select: () => query, order: () => query, range: () => query,
    eq: (key: string, value: unknown) => { rows = rows.filter(row => row[key] === value); return query; },
    in: (key: string, values: unknown[]) => { rows = rows.filter(row => values.includes(row[key])); return query; },
    maybeSingle: () => { single = true; return query; },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data: single ? rows[0] ?? null : rows, error: null })),
  }; return query;
} } as unknown as SupabaseClient;

beforeEach(() => {
  input = { nodeIds: ['source', 'target', 'other'], currentNodeIds: ['source'], courseOrder: [{ nodeId: 'target', lessonOrder: 1, coverageOrder: 1 }], prerequisiteEdges: [{ id: 'edge', source: 'source', target: 'target', strength: 'hard' }] };
  mocks.route.mockImplementation(async () => ({ input }));
  mocks.version.mockResolvedValue({ id:'version',snapshot:{}, constraints: { includeNodeIds: [], excludeNodeIds: [] } }); mocks.micro.mockResolvedValue({});
  tables = {
    knowledge_edge_actions: [{ id: 'action', edge_id: 'edge', status: 'active', type: 'micro_learning', estimated_minutes: 5, difficulty: 1, required_capability_ids: [], resource_requirements: [], updated_at: '1' }],
    course_action_bindings: [{ id: 'binding', action_id: 'action', course_id: 'course', available: true, resources: [], micro_path_id: 'second-path', updated_at: '1' }],
    micro_learning_paths: ['first-path', 'second-path'].map(id => ({ id, course_id: 'course', knowledge_id: 'target', mode: 'learn', status: 'published' })),
  };
});
describe('explicit Action execution authority', () => {
  it('executes the bound Micro even when another path sorts first', async () => {
    expect((await requireActionExecution(client, 'learner', 'course', 'action')).microPathId).toBe('second-path');
  });
  it.each([null, 'missing-path', 'wrong-target'])('never guesses an executor when reference is %s', async pathId => {
    tables.course_action_bindings[0].micro_path_id = pathId;
    tables.micro_learning_paths.push({ id: 'wrong-target', course_id: 'course', knowledge_id: 'other', mode: 'learn', status: 'published' });
    await expect(requireActionExecution(client, 'learner', 'course', 'action')).rejects.toMatchObject({ status: 422 });
  });
  it('blocks source missing even on a non-gating enables relation', async () => {
    input.prerequisiteEdges = []; input.enablesEdges = [{ id: 'edge', source: 'source', target: 'target', relation: 'enables', strength: 1 }];
    input.currentNodeIds = [];
    await expect(requireActionExecution(client, 'learner', 'course', 'action', 'edge')).rejects.toMatchObject({ code: 'action_conditions_unmet' });
  });
  it('checks real hard prerequisites, but ignores enables as a gate', async () => {
    input.enablesEdges = [{ id: 'support', source: 'other', target: 'target', relation: 'enables', strength: 1 }];
    expect((await requireActionExecution(client, 'learner', 'course', 'action')).microPathId).toBe('second-path');
    input.prerequisiteEdges = [...input.prerequisiteEdges, { id: 'hard', source: 'other', target: 'target', strength: 'hard' }];
    await expect(requireActionExecution(client, 'learner', 'course', 'action', 'edge')).rejects.toMatchObject({ code: 'target_prerequisite_required' });
  });
  it('requires a formal valid route for new selections', async () => {
    mocks.version.mockResolvedValue(null);
    await expect(requireActionExecution(client, 'learner', 'course', 'action')).rejects.toMatchObject({ code: 'action_outside_route' });
  });
  it('requires an explicit Assignment and target coverage', async () => {
    tables.knowledge_edge_actions[0].type = 'practice_task';
    tables.course_action_bindings[0].micro_path_id = null;
    await expect(requireActionExecution(client, 'learner', 'course', 'action')).rejects.toMatchObject({ code: 'action_assignment_unavailable' });
    tables.course_action_bindings[0].assignment_id = 'task';
    tables.course_assignments = [{ id: 'task', course_id: 'course', mode: 'answer', experience: { type: 'answer' } }];
    tables.assignment_coverages = [{ course_id: 'course', assignment_id: 'task', node_id: 'other' }];
    await expect(requireActionExecution(client, 'learner', 'course', 'action')).rejects.toMatchObject({ code: 'action_assignment_unavailable' });
  });
  it('can repeat a real historical edge after acquired capability prunes the candidate model', async () => {
    input.currentNodeIds = ['source', 'target'];
    await expect(requireActionExecution(client, 'learner', 'course', 'action')).rejects.toMatchObject({ code: 'action_outside_route' });
    expect((await requireActionExecution(client, 'learner', 'course', 'action', 'edge')).microPathId).toBe('second-path');
  });
  it('starts a first bound Action on an explicitly included acquired Bridge relation', async () => {
    input.currentNodeIds = ['source', 'target'];
    mocks.version.mockResolvedValue({ id:'version',snapshot:{valid:true,selectedNodeIds:['source','target'],executionSteps:[{edgeId:'edge',actionId:'action',sourceNodeId:'source',targetNodeId:'target',order:0}]}, constraints: { includeNodeIds: ['source'], excludeNodeIds: [] } });
    expect((await requireActionExecution(client, 'learner', 'course', 'action')).microPathId).toBe('second-path');
  });
  it('rejects a new route Action when its source is missing, including non-gating relations', async () => {
    input.currentNodeIds = [];
    input.courseOrder = [{ nodeId: 'source', lessonOrder: 0, coverageOrder: 0 }, ...input.courseOrder];
    input.prerequisiteEdges = [{ id: 'missing>source', source: 'missing', target: 'source', strength: 'hard' }];
    input.enablesEdges = [{ id: 'edge', source: 'source', target: 'target', relation: 'enables', strength: 1 }];
    await expect(requireActionExecution(client, 'learner', 'course', 'action')).rejects.toMatchObject({ code: 'action_outside_project' });
  });
  it('retains target hard gates for a new formally selected relation', async () => {
    input.prerequisiteEdges = [...input.prerequisiteEdges, { id: 'other-hard', source: 'other', target: 'target', strength: 'hard' }];
    await expect(requireActionExecution(client, 'learner', 'course', 'action')).rejects.toMatchObject({ code: 'target_prerequisite_required' });
  });
  it('does not repeat a retained Practice through an explicitly excluded capability', async () => {
    tables.knowledge_edge_actions[0].type = 'practice_task';
    mocks.version.mockResolvedValue({ id:'version',snapshot:{}, constraints: { includeNodeIds: [], excludeNodeIds: ['target'] } });
    await expect(requireActionExecution(client, 'learner', 'course', 'action', 'edge')).rejects.toMatchObject({ code: 'action_excluded' });
  });
  it('does not advertise workflow execution without ActionRun result lineage', async () => {
    tables.knowledge_edge_actions[0].type = 'practice_task';
    tables.course_action_bindings[0].micro_path_id = null; tables.course_action_bindings[0].assignment_id = 'task';
    tables.course_assignments = [{ id: 'task', course_id: 'course', mode: 'workflow' }];
    await expect(requireActionExecution(client, 'learner', 'course', 'action')).rejects.toMatchObject({ code: 'action_assignment_unavailable' });
  });
  it('rejects a different Action on the same formal Edge and preserves the chosen reference',async()=>{
    mocks.version.mockResolvedValue({id:'version',constraints:{includeNodeIds:[],excludeNodeIds:[]},snapshot:{valid:true,executionSteps:[{edgeId:'edge',actionId:'other-action',sourceNodeId:'source',targetNodeId:'target',order:0}]}});
    await expect(requireActionExecution(client,'learner','course','action')).rejects.toMatchObject({code:'action_not_selected_in_route'});
    // A real completed execution may repeat independently of future choices.
    tables.edge_action_runs=[{user_id:'learner',course_id:'course',action_id:'action',edge_id:'edge',status:'completed',execution_version:1}];
    expect((await requireActionExecution(client,'learner','course','action','edge')).microPathId).toBe('second-path');
  });
  it('keeps adopted steps executable after UKS prunes the dynamically replanned graph',async()=>{
    input.currentNodeIds=['source','target'];
    mocks.version.mockResolvedValue({id:'version',constraints:{includeNodeIds:[],excludeNodeIds:[]},snapshot:{valid:true,executionSteps:[{edgeId:'edge',actionId:'action',sourceNodeId:'source',targetNodeId:'target',order:0}]}});
    expect((await requireActionExecution(client,'learner','course','action')).routeVersionId).toBe('version');
  });

});

it('server blocks later same-Edge Actions and reaches the next Edge without a UKS write',async()=>{
 const steps=[{edgeId:'edge',actionId:'first',sourceNodeId:'source',targetNodeId:'target',order:0},{edgeId:'edge',actionId:'action',sourceNodeId:'source',targetNodeId:'target',order:1},{edgeId:'next',actionId:'next-action',sourceNodeId:'target',targetNodeId:'other',order:2}];
 mocks.version.mockResolvedValue({id:'version',constraints:{includeNodeIds:[],excludeNodeIds:[]},snapshot:{valid:true,executionSteps:steps}});
 await expect(requireActionExecution(client,'learner','course','action')).rejects.toMatchObject({code:'route_step_not_available'});
 tables.edge_action_runs=[{user_id:'learner',course_id:'course',edge_id:'edge',action_id:'first',execution_version:2,status:'completed'}];
 expect((await requireActionExecution(client,'learner','course','action')).routeVersionId).toBe('version');
 tables.edge_action_runs.push({user_id:'learner',course_id:'course',edge_id:'edge',action_id:'action',execution_version:2,status:'completed'});
 input.courseOrder=[...input.courseOrder,{nodeId:'other',lessonOrder:2,coverageOrder:0}];
 input.prerequisiteEdges=[...input.prerequisiteEdges,{id:'next',source:'target',target:'other',strength:'hard'}];
 tables.knowledge_edge_actions.push({...tables.knowledge_edge_actions[0],id:'next-action',edge_id:'next'});
 tables.course_action_bindings.push({...tables.course_action_bindings[0],id:'next-binding',action_id:'next-action',micro_path_id:'next-path'});
 tables.micro_learning_paths.push({id:'next-path',course_id:'course',knowledge_id:'other',mode:'learn',status:'published'});
 expect((await requireActionExecution(client,'learner','course','next-action')).microPathId).toBe('next-path');
 expect(input.currentNodeIds).toEqual(['source']);expect(tables.user_knowledge_states).toBeUndefined();
});

it('accepts either independent hard incoming Action without waiting for the other',async()=>{
  input.currentNodeIds=['source','other'];
  input.prerequisiteEdges=[...input.prerequisiteEdges,{id:'other-hard',source:'other',target:'target',strength:'hard'}];
  const steps=input.prerequisiteEdges.map((edge,order)=>({edgeId:edge.id,actionId:order?'other-action':'action',sourceNodeId:edge.source,targetNodeId:edge.target,order}));
  mocks.version.mockResolvedValue({id:'version',constraints:{includeNodeIds:[],excludeNodeIds:[]},snapshot:{valid:true,executionSteps:steps}});
  tables.knowledge_edge_actions.push({...tables.knowledge_edge_actions[0],id:'other-action',edge_id:'other-hard'});
  tables.course_action_bindings.push({...tables.course_action_bindings[0],id:'other-binding',action_id:'other-action'});
  expect((await requireActionExecution(client,'learner','course','other-action')).routeVersionId).toBe('version');
  expect((await requireActionExecution(client,'learner','course','action')).routeVersionId).toBe('version');
  input.currentNodeIds=['source'];
  await expect(requireActionExecution(client,'learner','course','other-action')).rejects.toMatchObject({code:'route_step_not_available'});
  await expect(requireActionExecution(client,'learner','course','action')).rejects.toMatchObject({code:'target_prerequisite_required'});
});

it('resumes only the current bound practice run on a satisfied root in its formal local order',async()=>{
  const step={scope:'node',nodeId:'target',actionId:'action',order:0};
  const version={id:'version',routeId:'route',versionNumber:1,userId:'learner',courseId:'course',snapshot:{valid:true,selectedNodeIds:['target'],executionSteps:[step]},
    constraints:{includeNodeIds:[],excludeNodeIds:[]}};
  mocks.version.mockResolvedValue(version);
  input.currentNodeIds=['target']; input.prerequisiteEdges=[];
  const action={...tables.knowledge_edge_actions[0],edge_id:null,node_id:'target',type:'practice_task'};
  const binding={...tables.course_action_bindings[0],micro_path_id:null,assignment_id:'practice'};
  tables.knowledge_edge_actions=[action];tables.course_action_bindings=[binding];
  tables.course_assignments=[{id:'practice',course_id:'course',mode:'instruction'}];
  tables.assignment_coverages=[{assignment_id:'practice',course_id:'course',node_id:'target'}];
  tables.knowledge_nodes=[{id:'target',status:'active'}];
  tables.edge_action_runs=[{id:'current',user_id:'learner',course_id:'course',edge_id:null,node_id:'target',
    action_id:'action',execution_version:2,binding_id:'binding',assignment_id:'practice',status:'in_progress',started_at:'now',
    execution_snapshot:{action:{...action},binding:{...binding},targetId:'target',sourceId:null,routeVersionId:'version'}}];
  const execute=(scope?:true|{practiceRunId:string})=>requireActionExecution(client,'learner','course','action',scope);
  const resume=()=>execute({practiceRunId:'current'});
  expect((await resume()).binding?.assignment_id).toBe('practice');
  await expect(execute()).rejects.toMatchObject({code:'route_step_not_available'});
  await expect(execute(true)).rejects.toMatchObject({code:'route_step_not_available'});
  await expect(execute({practiceRunId:'other'})).rejects.toMatchObject({code:'action_executor_changed'});
  tables.edge_action_runs[0].status='selected';
  await expect(resume()).rejects.toMatchObject({code:'route_step_not_available'});
  tables.edge_action_runs[0].status='in_progress';
  mocks.origin.mockResolvedValueOnce(undefined);
  mocks.version.mockResolvedValueOnce({...version,id:'changed'});
  await expect(resume()).rejects.toMatchObject({code:'action_executor_changed'});
  mocks.origin.mockResolvedValueOnce(version);
  mocks.version.mockResolvedValueOnce({...version,id:'next',versionNumber:2});
  expect((await resume()).routeVersionId).toBe('next');
  expect(mocks.origin).toHaveBeenCalledWith(client,'learner','course','version');
  mocks.version.mockResolvedValueOnce({...version,snapshot:{...version.snapshot,executionSteps:[{...step,actionId:'prior'},{...step,order:1}]}});
  await expect(resume()).rejects.toMatchObject({code:'route_step_not_available'});
  tables.course_action_bindings[0].updated_at='changed';
  await expect(resume()).rejects.toMatchObject({code:'action_executor_changed'});
});
