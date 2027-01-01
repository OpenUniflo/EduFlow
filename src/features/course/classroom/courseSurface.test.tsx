// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider, useSearchParams } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { outputDisplay, relationView, RelationSwitch, useRelationLayer } from "./courseSurface";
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
    const openSearch = () => act(() => host.querySelector<HTMLButtonElement>(".cw-output-caption button")!.click());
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

it("uses the exact saved source version on the arrow and skips ambiguous placements", () => {
  const twoPoints:ClassCourseMap={title:"Course",chapters:[{
    id:"ch",title:"Section",nodes:[
      map.chapters[0].nodes[0],
      {...map.chapters[0].nodes[0],id:"last",tasks:[{id:"b",title:"Conclusion"}]},
    ],
  }]};
  const result={...version,id:"result",outputId:"分析",taskId:"b",version:1};
  const summary={versions:[{...version,id:"new",version:4},version,result],
    uses:[{targetId:result.id,sourceId:version.id,input:"answer",basis:"text" as const}]};
  const inspect=vi.fn(),locate=vi.fn();
  function display(course:ClassCourseMap){
    const relations=relationView(course,summary,[definition]);
    return outputDisplay({map:course,relations,layer:{locate,focus:undefined,output:true,change:vi.fn()},inspect});
  }
  const view=display(twoPoints);
  expect(view.cards.get("a")).toEqual(["Report · 共 2 版"]);
  const labels=[...view.labels.values()];
  expect(labels).toHaveLength(1);
  expect(labels[0].text).toBe("分析用到了Report第 3 版");
  labels[0].open();
  expect(locate).toHaveBeenCalledWith(result);
  expect(inspect).toHaveBeenCalledWith("last",expect.objectContaining({chapterId:"ch"}));
  expect(display({...twoPoints,chapters:[...twoPoints.chapters,map.chapters[1]]}).labels.size).toBe(0);
});
