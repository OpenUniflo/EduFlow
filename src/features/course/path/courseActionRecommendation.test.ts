import { expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActionRunHistory } from '@/features/actions/ActionRunHistory';
import { actionAlternatives, type ActionData, type ActionRun, type EdgeAction } from '@/features/actions/model';
import { routeExecutionProgress } from '@/shared/learning/routeExecution';
const edge = { id: 'fact', source: 'A', target: 'B', relation: 'enables' as const, strength: 1 };
const action = (id: string, minutes: number): EdgeAction => ({ id, edge_id: edge.id, type: 'practice_task', title: id, description: '', estimated_minutes: minutes, difficulty: 1, resource_requirements: [], required_capability_ids: [], expected_evidence: '', status: 'active', provenance: {} });
const data: ActionData = { actions: [action('expensive', 20), action('cheap', 10)], bindings: [], runs: [], availableActionIds: ['expensive','cheap'], availableMicroActionIds: [] };
const run: ActionRun = { id: 'run', course_id: 'course', user_id: 'user', action_id: 'cheap', binding_id: null, status: 'in_progress', edge_id: edge.id, execution_snapshot: {action: data.actions[1],binding:null,sourceId:'A',targetId:'B'}, created_at:'2026-10-04',started_at:null,completed_at:null,evidence_source_id:null,micro_path_id:null };

const choice = (actionId: string, order = 0) => ({
  edgeId: edge.id, actionId, sourceNodeId: edge.source, targetNodeId: edge.target, order
});

it('recommends Practice without Micro using the same availability and ascending cost', () => {
  const plans = actionAlternatives('course', edge, data, new Set(['A']));
  expect(plans.map(item => [item.action.id, item.cost.available])).toEqual([['cheap', true], ['expensive', true]]);
  expect(actionAlternatives('course', edge, data, new Set()).every(item => !item.cost.available)).toBe(true);
  expect(actionAlternatives('course', undefined, data, new Set(['A']))).toEqual([]);

  // The adopted first step remains the only suggestion even when planning ranked it second.
  const result = routeExecutionProgress({ userId: 'user', courseId: 'course', facts: [edge], acquiredNodeIds: ['A'],
    steps: [choice('expensive'), choice('cheap', 1)], runs: [] });
  expect(result.availableStepIndexes).toEqual([0]);
  expect(result.recommendedStepIndex).toBe(0);
});
it('retains owned execution outside the route when the server permits continuation despite absent client summaries', async () => {
  const noWrite = ():never => { throw Error('Reading history cannot perform an action'); };
  const history = (ids: string[]) => renderToStaticMarkup(createElement(ActionRunHistory, {
    runs: [run], courseId: 'course', visibleEdgeIds: new Set<string>(), acquiredIds: new Set<string>(), title: id => id,
    control: { ...data, actions: [], runs: [run], continuableRunIds: ids, error:'', busy:false, loading:false,
      scopeKey:'course', reload:noWrite, select:noWrite, start:noWrite, transition:noWrite }
  }));
  const allowed = history([run.id]);
  expect(allowed).toContain('cheap');
  expect(allowed).toContain('该关系不在当前视图中');
  expect(allowed).toContain('继续当前行动');
  expect(history([])).not.toContain('继续当前行动');
  const other = routeExecutionProgress({ userId:'user', courseId:'other', steps:[choice('cheap')], runs:[run],
    facts: [], acquiredNodeIds: [] });
  expect(other.recommendedStepIndex).toBeUndefined();
  expect(other.completed).toEqual([false]);

  // Both courses are readable. Only this run's course may return it for continuation.
  const tables: Record<string, Record<string, unknown>[]> = {
    courses: ['course', 'other'].map(id => ({ id, lifecycle: 'published' })), edge_action_runs: [{ ...run }]
  };
  const client = { from(table: string) {
    let rows = tables[table];
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { rows = rows.filter(row => row[key] === value); return query; },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null })
    };
    return query;
  } };
  vi.doMock('../../../../api/_lib/supabase.js', () => ({ createUserSupabase: async () => ({client, user: {id: run.user_id}}) }));
  try {
    const {default: handler} = await import('../../../../api/learner');
    const {activeRelease,releaseHeaders} = await import('../../../../api/_lib/http');
    const read = async (courseId: string) => {
      const response = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
      // Mirror the edge-actions rewrite into the learner handler in both releases.
      const query = {resource:'edge-actions', courseId, runId:run.id, ...(activeRelease().courses ? {__paired:'1'} : {})};
      await handler({method:'GET', query, headers:releaseHeaders()} as unknown as Parameters<typeof handler>[0],
        response as unknown as Parameters<typeof handler>[1]);
      return [response.status.mock.calls[0][0], response.json.mock.calls[0][0]];
    };
    expect(await read('course')).toEqual([200, {run, microStepIds:[]}]);
    expect(await read('other')).toMatchObject([404, {error:{code:'run_not_found'}}]);
  } finally {
    vi.doUnmock('../../../../api/_lib/supabase.js');
  }
  const progress = (courseId: string) => routeExecutionProgress({userId:run.user_id, courseId,
    steps:[choice('cheap')], runs:[{...run,status:'completed'}], facts:[edge], acquiredNodeIds:['A']});
  expect(progress('course').completed).toEqual([true]);
  expect(progress('other').completed).toEqual([false]);
  expect(progress('other').recommendedStepIndex).toBe(0);
});
it('never automatically recommends a completed run as another execution', () => {
  const completed = {...run,status:'completed' as const};
  const steps = [choice('cheap'), choice('expensive', 1)];
  const progress = routeExecutionProgress({ userId:'user', courseId:'course', facts:[edge], acquiredNodeIds:['A'], runs:[completed], steps });
  expect(progress.completed).toEqual([true, false]);
  expect(progress.recommendedStepIndex).toBe(1);
  expect(actionAlternatives('course', edge, {...data, runs:[completed]}, new Set(['A']))[0].action.id).toBe('expensive');
});

it('does not let a blocked historical selection suppress available alternatives', () => {
  const blocked = {...run,action_id:'archived',status:'selected' as const};
  const alternatives = actionAlternatives('course', edge, {...data,runs:[blocked],continuableRunIds:[]}, new Set(['A']));
  expect(alternatives.map(item => item.action.id)).toEqual(['cheap', 'expensive']);
  expect(alternatives.every(item => item.cost.available)).toBe(true);
  const progress = routeExecutionProgress({ userId:'user', courseId:'course', facts:[edge], acquiredNodeIds:['A'],
    steps:[choice('archived')], runs:[blocked], options:[] });
  expect(progress.recommendedStepIndex).toBeUndefined();
});
it('leaves additional alternatives for an acquired target to explicit practice', () => {
  const progress = routeExecutionProgress({ userId:'user', courseId:'course', facts:[edge], acquiredNodeIds:['A','B'],
    steps:[choice('cheap')], runs:[] });
  expect(progress.recommendedStepIndex).toBeUndefined();
  expect(progress.satisfied).toEqual([true]);
  expect(progress.completed).toEqual([false]);
  expect(progress.availableStepIndexes).toEqual([0]);
});
