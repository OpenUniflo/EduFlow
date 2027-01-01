// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider, useSearchParams } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { relationView, RelationSwitch, useRelationLayer } from "./courseSurface";
import type { ClassCourseMap } from "./courseMap";

const map: ClassCourseMap = {
  title: "Course",
  chapters: ["one", "two"].map(id => ({
    id, title: id,
    nodes: [{ id: "p", title: "Point", content: "", materials: [], tasks: [{id: "a", title: "Activity"}] }],
  })),
};
const definition = {id: "a", outputContract: {
  outputs: [{id: "o", type: "text" as const, name: "Report", field: "answer"}], references: [],
}};
const version = {id: "v", version: 3, taskId: "a", outputId: "o", createdAt: "2026-01-01"};

it("does not count a declaration or an unreferenced version as an actual use", () => {
  const preview = relationView(map, undefined, [definition]);
  expect(preview.versions).toEqual([]);
  expect(preview.counts.size).toBe(0);
  const actual = relationView(map, {versions: [version], uses: []}, [definition]);
  expect(actual.counts.get("a")).toBe(1);
  expect(actual.links).toHaveLength(0);
  expect(actual.details).toHaveLength(0);
});

it("finds an output by its declared name and lets the learner choose its exact placement", async () => {
  const inspect = vi.fn();
  const relations = relationView(map, {versions: [version], uses: []}, [definition]);
  function Example() {
    const [params] = useSearchParams();
    const layer = useRelationLayer(params);
    return <RelationSwitch layer={layer} relations={relations} map={map} inspect={inspect}/>;
  }
  const router = createMemoryRouter([{path: "/", element: <Example/>}], {
    initialEntries: ["/", "/?connections=output"],
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<RouterProvider router={router}/>));
    const openSearch = () => act(() => host.querySelector<HTMLButtonElement>(".cw-output-caption .cw-find-saved")!.click());
    openSearch();
    await act(async () => { await router.navigate(-1); });
    await act(async () => { await router.navigate(1); });
    expect(host.querySelector("dialog")).toBeNull();
    openSearch();
    act(() => {
      host.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
    });
    expect(host.querySelector("dialog")).toBeNull();
    openSearch();
    const input = host.querySelector("input")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"report");
      input.dispatchEvent(new Event("input",{bubbles:true}));
    });
    const rows = host.querySelectorAll<HTMLButtonElement>("dialog > div button");
    expect(rows).toHaveLength(2);
    expect(rows[1].textContent).toContain("Report · 第 3 版");
    act(() => rows[1].click());
    expect(inspect).toHaveBeenCalledWith("p", expect.objectContaining({chapterId: "two"}));
    expect(host.querySelector("dialog")).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    router.dispose();
  }
});

it("keeps the referenced source on a marked chain, with history available after unmarking", () => {
  const twoPoints:ClassCourseMap={title:"Course",chapters:[{
    id:"ch",title:"Section",nodes:[
      map.chapters[0].nodes[0],
      {...map.chapters[0].nodes[0],id:"last",tasks:[{id:"b",title:"Conclusion"}]},
    ],
  }]};
  const result={...version,id:"result",outputId:"分析",taskId:"b",version:1};
  const summary={versions:[{...version,id:"new",version:4},version,result],
    uses:[{targetId:result.id,sourceId:version.id,input:"answer",basis:"text" as const}]};
  const marks=new Map([["a","Report"],["b","分析"]]);
  const view=relationView(twoPoints,summary,[definition],marks);
  expect(view.cards.get("a")).toMatchObject({title:"Report",version:"第 3 版",focus:version});
  expect(view.cards.get("b")?.focus).toEqual(result);
  expect(view.links).toHaveLength(1);
  const repeated={...twoPoints,chapters:[...twoPoints.chapters,map.chapters[1]]};
  expect(relationView(repeated,summary,[definition],marks).links).toHaveLength(0);
  const newer={...result,id:"newer",version:2};
  const next=relationView(twoPoints,{versions:[...summary.versions,newer],
    uses:[...summary.uses,{...summary.uses[0],targetId:newer.id,sourceId:"new"}]},[definition],marks);
  expect(next.cards.get("a")?.version).toBe("第 4 版");
  expect(next.details[0].source).toEqual(version);
  marks.delete("a");
  const hidden=relationView(twoPoints,summary,[definition],marks);
  expect(hidden.cards.has("a")).toBe(false);
  expect(hidden.links).toHaveLength(0);
  expect(hidden.tasks.get("a")?.versions).toHaveLength(2);
  expect(hidden.details).toEqual(view.details);
});

it("traces a result through the exact upstream versions, including branches, and skips unrelated edits",()=>{
  const ids=["first","other","middle","last","extra"];
  const graph:ClassCourseMap={title:"Course",chapters:[{id:"ch",title:"Section",
    nodes:ids.map(id=>({...map.chapters[0].nodes[0],id,tasks:[{id,title:id}]}))}]};
  const marks=new Map(ids.map(id=>[id,id]));
  const versions=ids.map(id=>({...version,id,taskId:id}));
  versions.push({...version,id:"later",taskId:"middle",version:4});
  const use=(sourceId:string,targetId:string)=>({sourceId,targetId,basis:"text" as const,input:sourceId});
  const summary={versions,uses:[use("first","middle"),use("extra","later"),use("middle","last"),use("other","last")]};
  const trace=relationView(graph,summary,[],marks,{chain:"last"});
  expect([...trace.cards.keys()]).toEqual(ids.slice(0,4));
  expect(trace.cards.get("middle")?.version).toBe("第 3 版");
  expect(trace.links.map(edge=>edge.sourceTask).sort()).toEqual(["first","middle","other"]);
  expect(trace.tasks.get("middle")?.versions).toHaveLength(2);
  expect(relationView(graph,summary,[],marks,{chain:"missing"}).cards.size).toBe(5);
  marks.delete("middle");
  expect(relationView(graph,summary,[],marks,{chain:"last"}).links.map(edge=>edge.sourceTask)).toEqual(["other"]);
});

it("shows a plan only for explicitly declared, unambiguous and marked output pairs",()=>{
  const graph:ClassCourseMap={title:"Course",chapters:[{...map.chapters[0],nodes:[
    map.chapters[0].nodes[0],{...map.chapters[0].nodes[0],id:"p2",tasks:[{id:"b",title:"Report"}]}]}]};
  const target={id:"b",outputContract:{outputs:[],references:[
    {taskId:"a",outputId:"o",input:"note",required:true},
  ]}};
  const marks=new Map([["a","Notes"],["b","Report"]]);
  const plan=()=>relationView(graph,undefined,[definition,target],marks,{planned:true});
  expect(plan().links).toEqual([expect.objectContaining({source:"p",target:"p2",basis:"planned"})]);
  expect(plan().versions).toEqual([]);
  expect(relationView(graph,undefined,[definition,target],marks).links).toEqual([]);
  target.outputContract.references[0].outputId="removed";
  expect(plan().links).toEqual([]);
  target.outputContract.references[0].outputId="o";
  graph.chapters.push(map.chapters[1]);
  expect(plan().links).toEqual([]);
  graph.chapters.pop();
  marks.delete("a");
  expect(plan().links).toEqual([]);
});

it("connects an unfinished chain with the published plan and never doubles a saved use",()=>{
  const ids=["a","b","c"];
  const graph:ClassCourseMap={title:"Course",chapters:[{...map.chapters[0],
    nodes:ids.map(id=>({...map.chapters[0].nodes[0],id,tasks:[{id,title:id}]}))}]};
  const marks=new Map(ids.map(id=>[id,id]));
  const tasks=ids.map((id,i)=>({id,outputContract:{outputs:definition.outputContract.outputs,
    references:i?[{taskId:ids[i-1],outputId:"o",input:"answer",required:true}]:[]}}));
  const versions=ids.map(id=>({...version,id,taskId:id}));
  const uses=ids.slice(1).map((targetId,i)=>({targetId,sourceId:ids[i],input:"answer",basis:"text" as const}));
  const before=relationView(graph,{versions:[],uses:[]},tasks,marks);
  expect(before.links.map(link=>link.basis)).toEqual(["planned","planned"]);
  expect(before.cards.get("a")?.saved).toBe(false);
  const partly=relationView(graph,{versions:versions.slice(0,2),uses:uses.slice(0,1)},tasks,marks,{chain:"c"});
  expect(partly.links.map(link=>link.basis)).toEqual(["text","planned"]);
  expect(partly.cards.size).toBe(3);
  expect(partly.cards.get("c")?.focus).toBeUndefined();
  expect(relationView(graph,{versions,uses},tasks,marks).links.map(link=>link.basis)).toEqual(["text","text"]);
  expect(relationView(graph,undefined,tasks,marks).links).toEqual([]);
});
