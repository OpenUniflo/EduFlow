import { expect, it } from "vitest";
import { reviewOnlyTargets } from "./classCourseGraph";
import type { KnowledgeGraph } from "../../src/features/knowledge/types";

it("allows only the class-authored activity without required paths or unmet hard dependencies", () => {
  const graph = { nodes: [{id:"topic",scope:"user",status:"active"},{id:"other",scope:"global",status:"active"}],
    edges: [{source:"other",target:"topic",strength:"hard"}] } as unknown as KnowledgeGraph;
  const ready = (id:string, learned:string[], required:string[]) =>
    reviewOnlyTargets([id],graph,new Set(learned),new Set(required));
  expect(ready("topic",[],[])).toBe(false);
  expect(ready("topic",["other"],["topic"])).toBe(false);
  expect(ready("topic",["other"],[])).toBe(true);
  expect(ready("other",[],[])).toBe(false);
  expect(ready("missing",[],[])).toBe(false);
});

it("requires the course prerequisite even if the shared target was learned elsewhere",async()=>{
  const {issuedPointReady}=await import("./classCourseGraph");
  const graph={nodes:[{id:"before",scope:"user",status:"active"},{id:"target",scope:"global",status:"active"}],
    edges:[],revisions:[]} as unknown as KnowledgeGraph;
  const map={title:"Course",chapters:[],relations:[{id:"edge",source:"before",target:"target",strength:"hard" as const}]};
  const ready=(base:string[],completed:string[],ids=["target"])=>issuedPointReady(ids,graph,map,
    new Set(base),new Set(completed),new Set());
  expect(ready(["target"],[])).toBe(false);
  expect(ready([],["before"])).toBe(false);
  expect(ready(["target"],["before"])).toBe(true);
  expect(ready([],[],["before"])).toBe(true);
  expect(ready(["missing"],["before"],["missing"])).toBe(false);
  graph.nodes[0].status="deprecated";
  expect(ready(["target"],["before"])).toBe(false);
});

it("A58 never borrows new live requirements for a fixed issued practice",async()=>{
  const {issuedReviewOnly}=await import("./classCourseGraph");
  const grant={id:"d",courseId:"c",className:"A",classId:"room",courseTitle:"C",revision:1,micro:[],publishedAt:"2026-01-01T00:00:00Z"};
  const context={grant,rows:[{id:"a",revision:1,taskId:"t",publishedAt:grant.publishedAt}],currentRevision:1,operation:"practice" as const,practiceTaskId:"t"};
  const map={chapters:[{id:"ch",nodes:[{id:"P",title:"P",revisionId:"r1",tasks:[{id:"t",practiceOnly:true,required:true}]}]}],relations:[]};
  for(const live of [false,true,false]){
    const tables:Record<string,unknown>={courses:{class_scoped:true},class_course_editions:{course_map:map},
      micro_learning_paths:live?[{knowledge_id:"P",course_id:null}]:[],
      class_course_point_positions:[{node_revision_id:"r1",knowledge_node_revisions:{node_id:"P"}}],
      knowledge_nodes:[{id:"P",scope:"global",current_revision_id:"r1",status:"active"}],user_knowledge_states:[]};
    const db={from(table:string){
      expect(table).not.toBe("micro_learning_paths");
      const q:Record<string,unknown>={data:tables[table],error:null};
      for(const m of ["select","eq","in","order","maybeSingle","range"])q[m]=()=>q;
      return q;
    }} as unknown as Parameters<typeof issuedReviewOnly>[0];
    expect(await issuedReviewOnly(db,"u","c",1,["P"],context)).toBe(true);
    expect(await issuedReviewOnly(db,"u","c",1,["P"],{...context,grant:{...grant,micro:[
      {id:"new",pointId:"P",title:"new",available:true,started:false,revision:1,required:true}
    ]}})).toBe(false);
  }
});
