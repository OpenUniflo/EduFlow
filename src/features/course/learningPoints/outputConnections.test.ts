import {expect,it} from "vitest";
import {connectionEdges,outputConnections,outputProjection,platformConnections,platformUses} from "./outputConnections";
import {coursePlacements} from "../classroom/coursePlacements";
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

const version=(taskId:string,number:number,outputId="result")=>({
  id:JSON.stringify([taskId,number,outputId]),taskId,outputId,version:number,createdAt:"2026-01-01",
});
const source=version("a",3),target=version("b",1);
const reference={sourceId:source.id,targetId:target.id,input:"left",basis:"local_run" as const};

it("tracks each consumed field and version apart from saved work, task pairs and rendered lines",()=>{
  const newer=version("a",4),other=version("b",2),own=version("b",1,"@input/note");
  const third={id:"c",title:"C"};
  const points={...map,chapters:map.chapters.map(ch=>({...ch,nodes:ch.nodes.map(node=>
    node.id==="a"?{...node,tasks:[...node.tasks,third]}:node)}))};
  const outputs={versions:[newer,source,target,other,own],uses:[
    reference,{...reference,input:"right"},{...reference,targetId:other.id},
    {...reference,input:"note",sourceId:own.id},reference,
  ]};
  const view=outputProjection(points,outputs);
  expect(view.tasks.get("c")?.versions).toEqual([]);
  expect(view.tasks.get("a")?.versions).toEqual([newer,source]);
  expect(view.tasks.get("b")?.versions).toEqual([target,other]);
  expect(view.versions).toHaveLength(4);
  expect(view.details.map(d=>[d.source.id,d.input,d.target.id])).toEqual([
    [source.id,"left",target.id],[source.id,"right",target.id],[source.id,"left",other.id],[own.id,"note",target.id],
  ]);
  expect(platformUses(outputs)).toEqual([
    {source_task:"a",target_task:"b",basis:"local_run"},{source_task:"b",target_task:"b",basis:"local_run"},
  ]);
  expect(view.unresolved).toEqual([]);
  expect(connectionEdges(view.links)).toEqual([expect.objectContaining({source:"a",target:"b"})]);
});

it("preserves ambiguous and unplaced uses without routing a line to the first appearance",()=>{
  const [a,b]=map.chapters[0].nodes;
  const repeated={...map,chapters:[...map.chapters,{id:"second",title:"Second",nodes:[a]}]};
  const outputs={versions:[source,target],uses:[reference]};
  const view=outputProjection(repeated,outputs);
  expect(view.tasks.size).toBe(2);
  expect(view.tasks.get("a")?.versions).toEqual([source]);
  expect(view.unresolved).toEqual([expect.objectContaining({source,target,
    sourceViews:coursePlacements(repeated).filter(p=>p.node.id==="a").map(p=>p.viewId),targetViews:["b"]})]);
  expect(view.links).toEqual([]);
  const missing=outputProjection({...map,chapters:[{...map.chapters[0],nodes:[b]}]},outputs);
  expect(missing.unresolved).toEqual([expect.objectContaining({source,target,sourceViews:[],targetViews:["b"]})]);
  const multiple=outputProjection({...map,chapters:[{...map.chapters[0],nodes:[a,{...b,tasks:[...b.tasks,...a.tasks]}]}]},outputs);
  expect(multiple.unresolved).toEqual([expect.objectContaining({sourceViews:["a","b"]})]);
  expect(multiple.links).toEqual([]);
});
