import {expect,it} from "vitest";
import {routeOnlyKnowledgeGraph as graph, routeOnlyRuntime} from "../runtime/courseFoundation.fixture";
import {editPointBodies} from "../learningPoints/reference";
import {teacherDraft} from "./teacherDraft";
const runtime={...routeOnlyRuntime,course:{...routeOnlyRuntime.course,lifecycle:"draft" as const}};
const node=graph.nodes[0];
it("A41 reuses confirmed pins and supplements across creator saves after the library changes",()=>{
  const first=teacherDraft(runtime,graph);
  const extra=editPointBodies(first.state,{[node.id]:"Further reading"});
  const changed={...graph,nodes:[{...node,currentRevisionId:"new",description:"New"}]};
  const next=teacherDraft(runtime,changed,{runtime,state:extra});
  expect(next.state.pointReferences[node.id]).toEqual({
    title:node.title,description:node.description,revisionId:node.currentRevisionId,supplement:"Further reading",
  });
  expect(()=>teacherDraft({...runtime,curriculumCoverages:[]},graph,{runtime,state:extra})).toThrow(/编辑器/);
  expect(()=>teacherDraft(runtime,{...graph,nodes:[]})).toThrow();
  expect(()=>teacherDraft(runtime,changed,{runtime,state:{...first.state,pointReferences:{}}})).toThrow(/核对引用/);
  expect(()=>teacherDraft(runtime,graph,{runtime,state:{...extra,courseId:"elsewhere"}})).toThrow(/切换/);
});
