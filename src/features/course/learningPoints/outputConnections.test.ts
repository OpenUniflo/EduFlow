import {expect,it} from "vitest";
import {connectionEdges,outputConnections,platformConnections} from "./outputConnections";
import {classStructure,routeClassEdges} from "../classroom/classPlane";

const map={title:"Sample",chapters:[{id:"chapter",title:"Stage",nodes:["a","b"].map(id=>({
  id,title:id,materials:[],content:"",tasks:[{id,title:id}],
}))}]};
const deliveries=["a","b"].map(id=>({id,taskId:id,revision:1,publishedAt:"2026-01-01",roundNumber:1}));
const use={source_delivery:"a",target_delivery:"b",basis:"text" as const};
it("only draws saved current uses and never fabricates a second learning point",()=>{
  const links=outputConnections(map,1,deliveries,[use,use]);
  expect(links).toHaveLength(1);
  expect(outputConnections(map,1,[...deliveries,{...deliveries[0],id:"new",roundNumber:2}],[use])).toEqual([]);
  expect(outputConnections(map,2,deliveries,[use])).toEqual([]);
  expect(connectionEdges([{...links[0],target:"a"}])).toEqual([]);
});
it("routes connections against fixed card coordinates without changing the course structure",()=>{
  const layout={points:[{id:"a",x:100,y:150},{id:"b",x:100,y:265}],frames:[{x:100,y:200,width:248,height:340}]};
  const original=structuredClone(layout);
  const structure=classStructure(map);
  const connections=connectionEdges(outputConnections(map,1,deliveries,[use]));
  const lines=routeClassEdges(layout,connections);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({source:"a",target:"b",relation:"output"});
  expect(layout).toEqual(original);
  expect(classStructure(map)).toBe(structure);
});

it("keeps actual same-point uses in details and deduplicates cross-point links",()=>{
  const points=[{id:"p",assignmentIds:["a","b","ambiguous"]},{id:"q",assignmentIds:["c","ambiguous"]}];
  const uses=["a","b","ambiguous","missing"].map(source_task=>({source_task,target_task:"c",basis:"text" as const}));
  const links=platformConnections(points,[...uses,...uses,{...uses[0],target_task:"b"}]);
  expect(links).toHaveLength(3);
  expect(connectionEdges(links)).toEqual([expect.objectContaining({source:"p",target:"q"})]);
});
