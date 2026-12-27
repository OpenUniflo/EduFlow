import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import * as project from './projectRoutePresentation';
import * as planning from './RoutePlanningPanel';

it('normal, editing and preview preserve the same model candidates',()=>{
  const graph={nodes:[{id:'A'},{id:'B'},{id:'candidate'}],edges:[]} as unknown as Parameters<typeof project.projectCapabilityGraph>[0];
  expect([...project.projectVisibleNodeIds(graph)]).toEqual(['A','B','candidate']);
  expect([...project.projectVisibleNodeIds(graph)]).toEqual(['A','B','candidate']);
  expect(graph.nodes).toHaveLength(3);
});
it('SVG context geometry excludes hidden endpoints as well as hidden nodes',()=>{
  const source=readFileSync('src/features/knowledge/components/KnowledgeAtlasScene.tsx','utf8');
  const context=source.slice(source.indexOf('const screenNode'),source.indexOf('const positionedBranches'));
  expect(context).toContain('isVisible(id)');
  expect(context).toContain('screenNode(node.id)');
  expect(context).toContain('screenNode(endpointId(edge.source))');
  expect(context).toContain('screenNode(endpointId(edge.target))');
  expect(context).toContain('start && end');
});
it('Draft details show explicit node, Edge and Action edits before Preview',()=>{
  const html=renderToStaticMarkup(<planning.DraftRouteDetails baseConstraints={{includeNodeIds:[],excludeNodeIds:[]}} draft={{includeNodeIds:['A'],excludeNodeIds:['X']}} baseSteps={[{edgeId:'ab',actionId:'old',sourceNodeId:'A',targetNodeId:'B',order:0}]} selectedEdgeIds={['ab','bc']} choices={[{edgeId:'ab',actionId:'new'}]} title={id=>`能力${id}`} actionTitle={id=>`行动${id}`} edgeTitle={id=>`关系${id}`}/>);
  for(const text of ['明确加入：能力A','明确排除：能力X','选择关系：关系bc','新增行动：行动new','移除行动：行动old']) expect(html).toContain(text);
  expect(html).not.toContain('最终能力');
});
it('formal Course Route does not load or render a legacy Practice authority',()=>{
  for (const page of ['pages/CourseGraphPage','pages/CourseLearnerRoutePage','immersive/CourseImmersivePage','classroom/PlatformCourse']) {
    const source=readFileSync('src/features/course/'+page+'.tsx','utf8');
    for (const old of ['loadNavigation','buildCourseNavigator','pendingPractices','实训待办','<dialog']) {
      expect(source,page).not.toContain(old);
    }
    if (page==='classroom/PlatformCourse') {
      // Only the display slot bearing the server's positioned recommendation is allowed.
      expect(source.match(/nextPractice/g)).toHaveLength(1);
      expect(source).toMatch(/nextPractice\s*=\s*\{\s*next\s*\?\s*<PracticeRouteNext\s+next=\{next\}/);
    } else expect(source,page).not.toContain('nextPractice');
  }
});
