// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';
import { apiRequest } from '@/shared/api/apiClient';
import { inspectRouteExecution, routeExecutionProgress, runMatchesStep, type RouteActionOption } from '@/shared/learning/routeExecution';
import { useEdgeActions } from '@/features/actions/EdgeActionPanel';
import { actionAlternatives, type ActionRun, type EdgeAction } from '@/features/actions/model';
import { KnowledgeNodeDetail } from '../components/KnowledgeNodeDetail';
import { routeOnlyKnowledgeGraph, routeOnlyRuntime } from '../runtime/courseFoundation.fixture';
import { CoursePathView } from './CoursePathView';

vi.mock('@/shared/api/apiClient', () => ({ apiRequest: vi.fn() }));

const steps = [
  { edgeId:'ab', actionId:'selected', sourceNodeId:'A', targetNodeId:'B', order:0 },
  { edgeId:'cb', actionId:'practice', sourceNodeId:'C', targetNodeId:'B', order:1 }
];
const facts = steps.map(step => ({ id:step.edgeId, source:step.sourceNodeId, target:step.targetNodeId, relation:'enables' as const, strength:1 }));
const snapshot = {
  selectedNodeIds:['A','C','B'], orderedNodeIds:['A','C','B'], currentKnowledgeIds:['A','C'],
  effectiveTargetNodeIds:['B'], prerequisiteEdges:[], bridgeKnowledgeIds:[], executionSteps:steps
};
const activeVersion = { id:'v1', courseId:'course', userId:'u', snapshot };
const action = (id:string, edge_id:string, type:EdgeAction['type']='micro_learning'):EdgeAction => ({
  id, edge_id, title:id, estimated_minutes:8, status:'active', type, description:'', difficulty:1,
  resource_requirements:[], required_capability_ids:[], expected_evidence:'', provenance:{}
});
const actions = [action('cheaper','ab'), action('selected','ab'), action('practice','cb','practice_task')];
const options:RouteActionOption[] = actions.map(item => ({
  edgeId:item.edge_id!, actionId:item.id, title:item.title, type:item.type, estimatedMinutes:item.estimated_minutes,
  weight:item.id==='cheaper'?1:8, planningAvailable:true, availableNow:true, reasons:[]
}));
const run = (id:string, actionId:string, edgeId:string, status:ActionRun['status']) =>
  ({ id, execution_version:2, user_id:'u', course_id:'course', action_id:actionId, edge_id:edgeId, status });
const progress = (runs:ReturnType<typeof run>[], acquiredNodeIds=snapshot.currentKnowledgeIds, offered=options) =>
  routeExecutionProgress({ userId:activeVersion.userId, courseId:activeVersion.courseId, facts,
    steps:activeVersion.snapshot.executionSteps, runs, acquiredNodeIds, options:offered });

// A controlled rendering fixture, never a source of execution eligibility.
const display:ComponentProps<typeof CoursePathView>['model'] = {
  version:null, steps:steps.map((step,index) => ({...step, action:actions[index+1], title:step.actionId, completed:false,
    state:'available', canExecute:true, satisfied:false, unavailable:false, reason:''})),
  recommendedStepIndex:0, progressionSatisfied:false, actionsCompleted:false, needsAdjustment:false, issue:''
};

describe('Course formal execution frontier',()=>{
  it('uses exactly adopted choices even when cheaper alternatives are first',()=>{
    const plan=inspectRouteExecution(activeVersion.snapshot,facts,options);
    expect(plan.complete).toBe(true);
    expect(plan.steps.map(step=>step.actionId)).toEqual(['selected','practice']);
    expect(progress([]).recommendedStepIndex).toBe(0);
  });
  it('outside-route in-progress history never displaces the formal current Step',()=>{
    const outside=run('outside','cheaper','ab','in_progress');
    expect(runMatchesStep(outside,steps[0])).toBe(false);
    expect(progress([outside]).recommendedStepIndex).toBe(0);
  });
  it('advances only from matching Action completion and resumes its exact Run',()=>{
    const before=structuredClone(steps);
    const runs=[run('done','selected','ab','completed'),run('now','practice','cb','in_progress')];
    const result=progress(runs);
    expect(result.completed).toEqual([true,false]);
    expect(result.recommendedStepIndex).toBe(1);
    expect(runs.find(row=>runMatchesStep(row,steps[result.recommendedStepIndex!]))).toMatchObject({id:'now',status:'in_progress'});
    expect(activeVersion.snapshot.executionSteps).toEqual(before);
  });
  it('unavailable selected Action stays explicit and is never replaced',()=>{
    const remaining=options.filter(item=>item.actionId!=='selected');
    const plan=inspectRouteExecution(activeVersion.snapshot,facts,remaining);
    expect(plan.steps[0].actionId).toBe('selected');
    expect(plan.issues).toContainEqual(expect.objectContaining({kind:'action_unavailable',actionId:'selected'}));
    expect(progress([],snapshot.currentKnowledgeIds,remaining).availableStepIndexes).not.toContain(0);
  });
  it('old missing choices require adjustment while intentionally empty decisions do not',()=>{
    const route={...snapshot,selectedNodeIds:['B'],orderedNodeIds:['B'],currentKnowledgeIds:['B']};
    const legacy=inspectRouteExecution({...route,executionSteps:undefined},[],[]);
    expect(legacy.complete).toBe(false);
    expect(legacy.issues[0].kind).toBe('action_required');
    expect(inspectRouteExecution({...route,executionSteps:[]},[],[]).complete).toBe(true);
  });
  it('restores a vertical Step path without a DAG or copied alternatives, and connectors never become facts',()=>{
    const before=structuredClone(display.steps);
    const html=renderToStaticMarkup(<CoursePathView model={display} onSelect={vi.fn()} onExecute={vi.fn()}/>);
    expect(html).toContain('navigator-track');expect(html).toContain('data-reading-order="true"');expect(html).toContain('data-step-action="selected"');
    expect(html).not.toContain('react-flow');expect(html).not.toContain('cheaper');expect(html).not.toContain('data-edge-id');
    expect(display.steps).toEqual(before);expect(html).toContain('推荐下一步');expect(html).toContain('可执行');expect((html.match(/>开始</g)??[]).length).toBe(2);
  });
});

it('distinguishes satisfied from completed and allows every GET frontier Action even when cached option readiness is stale',()=>{
  const stale=options.map(option=>({...option,availableNow:false,reasons:['previous source unavailable']}));
  const acquired=['A','C','B'];
  const result=progress([],acquired,stale);
  const history={actions,bindings:[],runs:[],availableMicroActionIds:['selected'],availableActionIds:['selected','practice']};
  for(const step of steps){
    const alternatives=actionAlternatives(activeVersion.courseId,{id:step.edgeId,source:step.sourceNodeId},history,new Set(acquired));
    expect(alternatives.find(item=>item.action.id===step.actionId)?.cost.available).toBe(true);
  }
  expect(result.satisfied).toEqual([true,true]);
  expect(result.completed).toEqual([false,false]);
  expect(result.availableStepIndexes).toEqual([0,1]);
  expect(result.reachableNodeIds).toContain('B');
  expect(result.recommendedStepIndex).toBeUndefined();
  const model={...display,recommendedStepIndex:-1,progressionSatisfied:true,
    steps:display.steps.map(step=>({...step,satisfied:true,state:'satisfied' as const}))};
  const html=renderToStaticMarkup(<CoursePathView model={model} onSelect={vi.fn()} onExecute={vi.fn()}/>);
  expect(html).toContain('路线目标已满足');expect(html).toContain('能力已满足 · 可选执行');expect(html).toContain('仍有可选补做行动');
  expect(html).not.toContain('路线行动已完成');
});

it('reopens the exact in-progress root from server approval without creating a fresh choice',async()=>{
  const rootStep={scope:'node' as const,nodeId:'A',actionId:'practice',order:0};
  const version={...activeVersion,snapshot:{...snapshot,selectedNodeIds:['A'],orderedNodeIds:['A'],
    currentKnowledgeIds:['A'],effectiveTargetNodeIds:['A'],executionSteps:[rootStep]}};
  const task:EdgeAction={...action('practice','edge','practice_task'),node_id:'A',edge_id:null};
  const current:ActionRun={...run('current','practice','edge','in_progress'),node_id:'A',edge_id:null,
    assignment_id:'task',binding_id:null,execution_snapshot:{action:task,binding:null,sourceId:null,targetId:'A',routeVersionId:version.id},
    created_at:'2026-10-04',started_at:'2026-10-04',completed_at:null,evidence_source_id:null,micro_path_id:null};
  const status=routeExecutionProgress({userId:version.userId,courseId:version.courseId,steps:version.snapshot.executionSteps,
    acquiredNodeIds:version.snapshot.currentKnowledgeIds,facts:[],runs:[current]});
  expect(status.orderedNodeStepIndexes).toEqual([0]);
  expect(status.availableStepIndexes).toEqual([]);
  expect(status.recommendedStepIndex).toBeUndefined();
  expect(status.completed).toEqual([false]);
  expect(status.satisfied).toEqual([true]);

  const node={...routeOnlyKnowledgeGraph.nodes[0],id:rootStep.nodeId};
  const runtime={...routeOnlyRuntime,course:{...routeOnlyRuntime.course,id:version.courseId}};
  function Detail({revision}:{revision:string}){
    const actions=useEdgeActions(version.courseId,true,revision,runtime.revision,version.userId);
    const location=useLocation();
    return <><output>{location.pathname+location.search}</output><KnowledgeNodeDetail node={node} runtime={runtime}
      graph={{nodes:[node],edges:[],revisions:[]}} knowledge={[{nodeId:'A',status:'practicing'}]} relations={[]}
      actions={actions} context="personal-route" routeVersionId={version.id} routeSteps={version.snapshot.executionSteps}
      initialActionId={version.snapshot.executionSteps[0].actionId} onSelect={vi.fn()}/></>;
  }
  const history={routeVersionId:version.id,actions:[task],runs:[current],bindings:[],availableActionIds:[],availableMicroActionIds:[]};
  const allowed={...history,continuableRunIds:[current.id]};
  const request=vi.mocked(apiRequest).mockResolvedValueOnce({...history,continuableRunIds:[]})
    .mockResolvedValueOnce(allowed).mockResolvedValueOnce({run:current}).mockResolvedValueOnce(allowed);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const element=document.createElement('div'),root=createRoot(element);
  const render=(revision:string)=>act(async()=>{root.render(<MemoryRouter><Detail revision={revision}/></MemoryRouter>);});
  const resume=()=>Array.from(element.querySelectorAll('button')).find(item=>item.textContent==='继续实践任务')!;
  try {
    await render('denied');
    expect(resume().disabled).toBe(true);
    await act(async()=>{resume().click();});
    expect(request.mock.calls).toEqual([['/api/edge-actions?courseId=course']]);
    await render('allowed');
    expect(resume().disabled).toBe(false);
    expect(element.textContent).not.toContain('开始已选行动');
    await act(async()=>{resume().click();});
    expect(request.mock.calls.flatMap(([,init])=>init?.body?[JSON.parse(String(init.body))]:[])).toEqual([{
      action:'transition',operation:'start',runId:current.id,routeVersionId:version.id,
      courseRevision:runtime.revision,expectedUserId:version.userId
    }]);
    expect(element.querySelector('output')?.textContent).toBe('/courses/course/assignments/task?actionRunId=current');
  } finally {
    await act(async()=>{root.unmount();});
    vi.unstubAllGlobals();
  }
});
