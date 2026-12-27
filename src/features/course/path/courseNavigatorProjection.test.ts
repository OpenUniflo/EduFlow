import { describe, expect, it } from 'vitest';
import { ApiMicroLearningRepository } from '@/features/learning/micro/ApiMicroLearningRepository';
import { computeNavigationPlan, navigationFrontier } from '@/shared/learning/navigationEngine';
import { recommendRouteAssignment } from '@/shared/learning/routeAssignments';
import { executionRelations } from '@/shared/learning/routeExecution';
import { planCourseRoute, type SelectedRoute } from '@/shared/learning/routePlanning';
import { satisfiesTeachingPrerequisite } from '@/shared/learning/teachingPrerequisites';
import { courseStatusLabel } from '@/shared/learning/courseFrontier';
import { microStepLabel, recordedRoute } from './courseNavigatorProjection';
import { projectCourseProgress } from './courseLearnerProjection';
import { resolveHomeNextStep } from './mainlineNext';
import { platformNextPractice } from './platformNextPractice';
import { routeOnlyRuntime, routeOnlyKnowledgeGraph } from '../runtime/courseFoundation.fixture';
import { buildCourseGraphData } from '../runtime/courseRuntime';
import type { CourseAssignment, UserAssignmentStatus, UserCourseState } from '../types';
import type { NavigationDecision, NavigationEngineInput, NavigationPlan } from '@/shared/learning/navigation';
import type { UserKnowledgeRecord } from '@/features/profile/types';

const graph = buildCourseGraphData(routeOnlyRuntime, undefined, routeOnlyKnowledgeGraph, []);
const id = 'route-knowledge';
const assignment = (name: string, order: number): CourseAssignment => ({ id: name, courseId: routeOnlyRuntime.course.id, title: name, order, description: 'Task', requirements: [], expectedOutput: 'Output', acceptanceCriteria: [], mode: 'instruction', completionCriterion:'accepted' });
const runtime = { ...routeOnlyRuntime, assignments: [assignment('second', 2), assignment('first', 1), assignment('third', 3), assignment('fourth', 4)], assignmentCoverages: ['first','second','third','fourth'].map(name => ({ id: name, assignmentId: name, nodeId: id, role: 'practice' as const, required:true })) };
const knowledge = [{ nodeId: id, status: 'learned' }] as UserKnowledgeRecord[];
const decision: NavigationDecision = { decisionId: 'd', decidedAt: '', policyVersion: 'course-rule-v6', courseId: runtime.course.id, courseRevision:runtime.revision, path: [{ nodeId: id, title: 'Route', state: 'underway', blockedBy: [] }], skippedNodeIds: [], nextAction: { kind: 'next', resourceKind: 'micro', resourceId: 'micro', nodeId: id, reasonCode: 'begin_required_micro', reason: 'Learn' } };

const state = (statuses: Record<string, UserAssignmentStatus>): UserCourseState => ({
  userId:'learner', courseId:runtime.course.id, isActive:true, updatedAt:'2026-10-04', materialStates:{},
  assignmentStates:Object.fromEntries(Object.entries(statuses).map(([assignmentId, status]) => [assignmentId, { assignmentId, status }]))
});
const input: NavigationEngineInput = {
  courseId:runtime.course.id, targetNodeIds:[id], nodes:[{id,title:'Route Knowledge',lessonOrder:0,coverageOrder:0}],
  prerequisiteEdges:[], knowledgeStatuses:{}, microPaths:[], completedMicroPathIds:[], assignments:[], assignmentOutcomes:{}, materials:[]
};
const completed = computeNavigationPlan({...input, knowledgeStatuses:{[id]:'learned'}});
function micro(plan:NavigationPlan, minutes?:number) {
  return microStepLabel(resolveHomeNextStep({decision:plan,runtime,microTitle:graph.knowledgeNodes.find(n=>n.id===plan.nextAction.nodeId)?.title,
    microMinutes:minutes}),plan);
}
function facts(courseState?:UserCourseState) {
  return projectCourseProgress({ runtime, courseState, records:knowledge });
}

describe('Course navigator projection', () => {
  it('shows confirmed capability separately from unfinished required teaching without bypassing navigation', () => {
    const records: UserKnowledgeRecord[] = [{ nodeId: id, status: 'learned', updatedAt: '2026-10-04T00:00:00Z' }];
    const result = projectCourseProgress({runtime,records,microFor:()=>({required:true,pathId:'micro',pendingRequired:true})});
    expect(satisfiesTeachingPrerequisite(result.statusByNode.get(id))).toBe(true);
    expect(result.statusByNode.get(id)).not.toBe('mastered');
    expect(recordedRoute(graph,decision,records)?.route[0].state).toBe('current');
    expect(micro(decision)?.action.pathId).toBe('micro');
    expect(result.complete).toBe(false);
    expect(result.assignments.every(item=>!item.eligibility.canStart)).toBe(true);
    expect(recordedRoute(graph,decision,records)?.recentKnowledgeUpdates.map(item=>item.nodeId)).toEqual([id]);
    expect(satisfiesTeachingPrerequisite('learning')).toBe(false);
  });
  it('maps only actual Decision reasons and preserves unrecognized server explanations', () => {
    expect(micro(decision)?.reason).toBe('按当前课程顺序继续学习。');
    const withReason = (reasonCode: string, reason: string) => micro({ ...decision, nextAction: { ...decision.nextAction, reasonCode, reason } });
    expect(withReason('criterion_insufficient', 'Server reason')?.reason).toBe('你最近在这一能力检查中未通过，先补强相关内容。');
    expect(withReason('future_reason', 'A factual server explanation')?.reason).toBe('A factual server explanation');
  });
  it('keeps nextAction separate from the ordered nextPractice and retains every debt', () => {
    const result = facts();
    expect(micro(decision,8)).toMatchObject({ action: { knowledgeId: id, pathId: 'micro' }, cta: '开始学习', estimatedMinutes: 8 });
    expect(result.assignments.map(item=>item.assignment.id)).toEqual(['first','second','third','fourth']);
    expect(recordedRoute(graph,decision,knowledge)?.route[0].state).toBe('current');
    // Only the service's actual frontier permits the next practice.
    expect(recommendRouteAssignment(result.assignments,result.orderedNodeIds,decision.nextAction)).toBeUndefined();
    expect(recommendRouteAssignment(result.assignments,result.orderedNodeIds,completed.nextAction)?.resourceId).toBe('first');
  });
  it('excludes accepted/completed; submitted remains visible but cannot restart', () => {
    const result = facts(state({ first:'submitted', second:'accepted', third:'completed' }));
    expect(result.assignments.map(item => [item.assignment.id,item.eligibility.cta])).toEqual([
      ['first','查看提交'],['second','查看结果'],['third','查看结果'],['fourth','开始实践任务']
    ]);
    expect(result.frontier.current?.taskId).toBe('fourth');
    expect(result.assignments[0].eligibility).toMatchObject({canStart:false,viewOnly:true});
  });
  it('requires learned coverage and satisfied assignment dependencies', () => {
    expect(projectCourseProgress({runtime,records:[]}).assignments.every(item=>!item.eligibility.canStart)).toBe(true);
    const dependent = { ...runtime, assignmentDependencies: [{ id: 'dependency', courseId: runtime.course.id, sourceAssignmentId: 'fourth', targetAssignmentId: 'first', strength: 'hard' as const }] };
    expect(projectCourseProgress({runtime:dependent,records:knowledge}).frontier.current?.taskId).toBe('second');
    expect(projectCourseProgress({runtime:dependent,records:knowledge,courseState:state({fourth:'accepted'})}).frontier.current?.taskId).toBe('first');
  });
  it('keeps soft Assignment guidance non-blocking', () => {
    const guided = {...runtime,assignmentDependencies:[{id:'soft',courseId:runtime.course.id,sourceAssignmentId:'fourth',targetAssignmentId:'first',strength:'soft' as const}]};
    expect(projectCourseProgress({runtime:guided,records:knowledge}).frontier.current?.taskId).toBe('first');
  });
  it('retains started debt after route changes, without declaring it ready', () => {
    const result = projectCourseProgress({runtime,records:[],courseState:state({first:'started'})});
    expect(result.assignments.filter(item=>item.status==='started')).toMatchObject([
      {assignmentId:'first',eligibility:{canStart:false,reason:'请先完成关联知识的学习。'}}
    ]);
    expect(result.frontier.current).toBeUndefined();
    expect(result.frontier.waiting).toEqual([{id,reason:'practice'}]);
    expect(recommendRouteAssignment(result.assignments,[],completed.nextAction)).toBeUndefined();
  });
  it.each([['skipped','completed'], ['learned','completed'], ['eligible','available'], ['blocked','locked'], ['underway','available']] as const)('maps navigation %s to %s', (source, target) => {
    const plan = { ...decision, path: [{ ...decision.path[0], state: source }], nextAction: { ...decision.nextAction, nodeId: undefined } };
    expect(recordedRoute(graph,plan,knowledge)?.route[0].state).toBe(target);
  });
  it('advances from current to completed with a fresh navigation decision', () => {
    expect(recordedRoute(graph,decision,knowledge)?.route[0].state).toBe('current');
    expect(recordedRoute(graph,completed,knowledge)?.route[0].state).toBe('completed');
    expect(navigationFrontier(input,completed.path).complete).toBe(true);
    expect(resolveHomeNextStep({decision:completed,runtime})).toBeNull();
    expect(facts().assignments.filter(item=>item.eligibility.canStart)).toHaveLength(4);
  });
  it.each(['material', 'assignment'] as const)('never promotes a legacy %s action', resourceKind => {
    const legacy = { ...decision, nextAction: { ...decision.nextAction, resourceKind, resourceId: 'first' } };
    expect(micro(legacy)).toBeNull();
    const result = facts();
    expect(result.assignments).toHaveLength(4);
    expect(result.frontier.current?.taskId).toBe('first');
    expect(result.complete).toBe(false);
    const practice = recommendRouteAssignment(result.assignments,result.orderedNodeIds,completed.nextAction)!;
    expect(platformNextPractice(runtime,{...decision,nextAction:practice})).toMatchObject({assignmentId:'first', title:'first'});
    expect(resolveHomeNextStep({runtime,decision:{...decision,nextAction:{
      kind:'next',resourceKind:'course',nodeId:id,reasonCode:'point_reading_required',reason:'阅读正文'
    }}})).toMatchObject({kind:'reading', nodeId:id});
  });
  it('exposes only learner presentation and a launch identity, never raw resource metadata', async () => {
    const result = micro({ ...decision, nextAction: { ...decision.nextAction, reasonCode: 'resume_required_micro', reason: 'Internal Micro Review policy', kind: 'review' } },8);
    expect(result).toEqual({ title: 'Route Knowledge', reason: '按当前课程顺序，继续上次未完成的学习。', estimatedMinutes: 8, cta: '开始学习', action: { knowledgeId: id, pathId: 'micro' } });
    expect(micro(computeNavigationPlan(input))).toBeNull();
    expect(micro(decision)?.estimatedMinutes).toBeUndefined();

    const paths = new ApiMicroLearningRepository();
    const path = { id:'micro', courseId:runtime.course.id, knowledgeId:id, scope:'course' as const, title:'Route Knowledge',
      estimatedMinutes:8, mode:'learn' as const, required:true, status:'published' as const, units:[] };
    await paths.hydrate(undefined, {paths:[path]});
    const target = resolveHomeNextStep({decision, runtime})!;
    expect(target).toMatchObject({kind:'micro', courseId:path.courseId, knowledgeId:id, pathId:path.id});
    const lookup = () => paths.getPath(target.knowledgeId!, {courseId:target.courseId, mode:'learn', pathId:target.pathId});
    expect(lookup()).toEqual(path);
    await paths.start(target.pathId!, target.courseId);
    expect(paths.getPathProgress(path.id)?.status).toBe('in_progress');

    // The decision is unchanged. A title and even a same-ID article cannot replace its vanished path.
    await paths.hydrate(undefined, {paths:[]});
    expect(lookup()).toBeNull();
    await paths.start(target.pathId!, target.courseId);
    expect(paths.getPathProgress(path.id)).toBeUndefined();
    expect(resolveHomeNextStep({decision, runtime:{...runtime, materials:[
      {id:path.id, courseId:path.courseId, order:0, title:'Article', type:'article', segments:[]}
    ]}})).toEqual(target);
  });
  it('distinguishes completed learning with practice debt from a fully complete course', () => {
    expect(navigationFrontier(input,completed.path).complete).toBe(true);
    const pending = facts();
    expect(pending.assignments.filter(item=>item.required && item.eligibility.canStart)).toHaveLength(4);
    expect(pending.complete).toBe(false);
    const passed = facts(state({first:'accepted',second:'completed',third:'accepted',fourth:'accepted'}));
    expect(passed.complete).toBe(true);
    expect(courseStatusLabel({...passed.frontier,reasons:[]})).toBe('已完成');
    const waiting = facts(state({first:'submitted',second:'accepted',third:'accepted',fourth:'accepted'}));
    expect(waiting.complete).toBe(false);
    expect(waiting.frontier.waiting).toEqual([{id,reason:'review'}]);
  });
  it('never mistakes missing assets, empty routes or contradictory completion for success', () => {
    const missing = computeNavigationPlan({...input,materials:[{id:'material',nodeId:id,order:1}]});
    expect(missing.nextAction).toMatchObject({nodeId:id,resourceKind:'course',reasonCode:'learning_content_unavailable'});
    expect(missing.path[0].title).toBe('Route Knowledge');
    expect(resolveHomeNextStep({decision:missing,runtime})).toBeNull();
    expect(facts().assignments).toHaveLength(4);
    const contradictory = {...missing,nextAction:{...missing.nextAction,reasonCode:'course_route_complete'}};
    expect(navigationFrontier(input,contradictory.path).complete).toBe(false);
    expect(navigationFrontier(input,[])).toMatchObject({state:'empty',complete:false});
  });
  it('shows dated acquired records from the current route without inferring an acquisition event', () => {
    const records: UserKnowledgeRecord[] = [
      { nodeId: 'outside-route', status: 'mastered', updatedAt: '2026-10-04T00:00:00Z' },
      { nodeId: id, status: 'learned', updatedAt: '2026-10-03T10:00:00Z' },
    ];
    expect(recordedRoute(graph,completed,records)?.recentKnowledgeUpdates).toEqual([records[1]]);
    expect(recordedRoute(graph,completed,[{nodeId:id,status:'learned',updatedAt:'invalid'}])?.recentKnowledgeUpdates).toEqual([]);
    expect(recordedRoute(graph,decision,records)?.recentKnowledgeUpdates).toEqual([records[1]]);
  });
  it('handles no decision, empty assets and foreign course decisions', () => {
    expect(projectCourseProgress({runtime:routeOnlyRuntime,records:knowledge}).assignments).toEqual([]);
    expect(resolveHomeNextStep({runtime,decision:null})).toBeNull();
    expect(resolveHomeNextStep({runtime,decision:{ ...decision, courseId: 'other' }})).toBeNull();
  });
  it('preserves factual fallback edges and rejects another course route view', () => {
    const edge = {id:'fact', source:id, target:'next', strength:'hard' as const};
    const plan = planCourseRoute({
      nodeIds:[id,'next'], currentNodeIds:[], prerequisiteEdges:[edge],
      courseOrder:[{nodeId:'next',lessonOrder:-1,coverageOrder:0},{nodeId:id,lessonOrder:0,coverageOrder:0}]
    });
    if (!plan.valid) throw Error('Expected a valid route');
    expect(executionRelations(plan.route,[])).toEqual([{...edge,relation:'prerequisite'}]);
    expect(plan.route.orderedNodeIds).toEqual([id,'next']);
    const enabling = { ...edge, id: 'a-enable', relation: 'enables' as const, strength: 1 };
    const hard = {...edge,relation:'prerequisite' as const};
    expect(executionRelations(plan.route,[hard,enabling])).toEqual(executionRelations(plan.route,[enabling,hard]));
    const foreign = {...decision,courseId:'other',path:[{...decision.path[0],nodeId:'foreign'}]};
    expect(recordedRoute(graph,foreign,knowledge)).toBeNull();
  });
  it('computes new bridge eligibility from formal hard facts while navigation is stale', () => {
    const bridge = {id:'bt',source:'bridge',target:'target',strength:'hard' as const};
    const selected = planCourseRoute({nodeIds:['bridge','target'],currentNodeIds:[],prerequisiteEdges:[bridge],
      courseOrder:[{nodeId:'target',lessonOrder:0,coverageOrder:0}]});
    if(!selected.valid) throw Error('Expected a valid route');
    const plan = computeNavigationPlan({...input,personalRoute:selected.route,prerequisiteEdges:selected.route.prerequisiteEdges,
      targetNodeIds:['target'],nodes:[{id:'bridge',title:'Bridge',lessonOrder:1,coverageOrder:0},{id:'target',title:'Target',lessonOrder:0,coverageOrder:0}]});
    expect(recordedRoute(graph,plan,[])?.route.find(item=>item.node.id==='target')).toMatchObject({state:'locked',blockedBy:['Bridge']});
    expect(executionRelations(selected.route,[]).map(edge=>edge.id)).toEqual(['bt']);
  });
  it('keeps real enables between retained acquired route nodes after candidate pruning', () => {
    const route: SelectedRoute = { orderedNodeIds:['bridge','target'],selectedNodeIds:['bridge','target'],
      currentKnowledgeIds:['bridge','target'],effectiveTargetNodeIds:['target'],bridgeKnowledgeIds:['bridge'],prerequisiteEdges:[] };
    const enabling = {id:'enable',source:'bridge',target:'target',relation:'enables' as const,strength:.8};
    const outside = {...enabling,id:'outside',source:'other'};
    expect(executionRelations(route,[outside,enabling])).toEqual([enabling]);
    const plan = computeNavigationPlan({...input,personalRoute:route,targetNodeIds:['target'],
      knowledgeStatuses:{bridge:'learned',target:'learned'},
      nodes:[{id:'bridge',title:'Bridge',lessonOrder:1,coverageOrder:0},{id:'target',title:'Target',lessonOrder:0,coverageOrder:0}]});
    expect(plan.path.map(item => item.state)).toEqual(['learned','learned']);
  });
  it('groups chapters without changing server route order', () => {
    const second = { ...graph.knowledgeNodes[0], id: 'next', chapterId: 'chapter-2' };
    const groups = {...graph, knowledgeNodes:[second,...graph.knowledgeNodes], chapters:[...graph.chapters,{...graph.chapters[0],id:'chapter-2',title:'Second chapter'}]};
    const plan:NavigationDecision = {...decision,path:[...decision.path,{nodeId:'next',title:'Next',state:'blocked',blockedBy:[]}]};
    const result = recordedRoute(groups, plan, knowledge)!;
    expect(result.sections.map(section => section.title)).toEqual(['Route','Second chapter']);
    expect(result.route.map(item => item.node.id)).toEqual([id,'next']);
  });
});

describe('personal route bridge presentation', () => {
  it('keeps server route bridges without fabricating curriculum context and launches the exact asset', () => {
    const bridgeDecision: NavigationDecision = { ...decision, path: [{ nodeId: 'bridge', title: 'Bridge', state: 'eligible', blockedBy: [] }, ...decision.path], nextAction: { ...decision.nextAction, nodeId: 'bridge', resourceId: 'bridge-micro' } };
    const model = recordedRoute(graph,bridgeDecision,knowledge)!;
    expect(model.route.map(item => item.node.id)).toEqual(['bridge', id]);
    expect(model.route[0].node).toEqual({ id: 'bridge', title: 'Bridge' });
    expect(model.sections[0]).toMatchObject({ bridge: true, title: '补充前置能力' });
    expect(micro(bridgeDecision)?.action).toEqual({ knowledgeId: 'bridge', pathId: 'bridge-micro' });
  });
});
