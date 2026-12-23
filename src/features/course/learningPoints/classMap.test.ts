import {expect,it} from "vitest";
import type {KnowledgeGraph} from "../../knowledge/types";
import {withClassPoints,type ClassMapPoint} from "./classMap";

const point:ClassMapPoint={id:"point",type:"conceptual",title:"Point",description:"Original",
  courseId:"course",classId:"a",revisionId:"r1",revision:1,authored:false};
const graph:KnowledgeGraph={nodes:[],edges:[],revisions:[]};

it("projects one identity from two authorized classes without inventing edges or retaining removed grants",()=>{
  const next={...point,classId:"b",revisionId:"r2",revision:2,description:"Updated"};
  const result=withClassPoints(graph,[next,point]);
  expect(result.nodes).toHaveLength(1);
  expect(result.nodes[0]).toMatchObject({id:"point",scope:"user",currentRevisionId:"r2",description:"Updated"});
  expect(result.edges).toBe(graph.edges);
  expect(withClassPoints(graph,[point]).nodes[0].description).toBe("Original");
  expect(withClassPoints(graph,[])).toBe(graph);
  expect(graph.nodes).toHaveLength(0);
});

it("does not overwrite an existing global identity with private course text",()=>{
  const source=withClassPoints(graph,[point]).nodes[0];
  const global={...source,scope:"global" as const,description:"Public"};
  const merged=withClassPoints({...graph,nodes:[global]},[point]);
  expect(merged.nodes).toEqual([global]);
});

it("keeps graph metadata and prioritizes the author's draft over an unrelated release counter",()=>{
  const original={...withClassPoints(graph,[point]).nodes[0],ownerId:"author",masteryCriteria:["Explain"]};
  const draft={...point,authored:true,draft:true,classId:null,description:"Changes"};
  const issued={...point,revision:30};
  for(const input of [[draft,issued],[issued,draft]]){
    const result=withClassPoints({...graph,nodes:[original]},input);
    expect(result.nodes).toEqual([{...original,description:"Changes"}]);
  }
});

it("A74 never ranks unrelated courses by their edition counter",()=>{
  const other={...point,classId:"z",courseId:"z",revision:100,revisionId:"r0",description:"Other edition"};
  for(const input of [[other,point],[point,other]]){
    expect(withClassPoints(graph,input).nodes[0]).toMatchObject({description:point.description});
  }
});
