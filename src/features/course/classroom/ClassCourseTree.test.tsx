// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { ClassCourseTree } from "./ClassCourseTree";
import { MilestonePorts } from "./MilestonePorts";
import { classPlane, classStructure, milestonePlane } from "./classPlane";
import type { ClassCourseMap } from "./courseMap";
import { coursePlacements } from "./coursePlacements";
import {relationView} from "./courseSurface";
import { courseStops } from "./courseStops";

vi.mock("@/shared/browser/webgl", () => ({ hasWebGL2: () => false }));

it("keeps chapters stable while replacing repeated point placements with independent tasks", async () => {
  const lessons = ["导入", "复习", "复习"].map((title, order) => ({
    id: "lesson-" + order, courseId: "course", chapterId: "chapter", title, order,
  }));
  const map: ClassCourseMap = {
    title: "Course",
    chapters: [{
      id: "chapter", title: "基础",
      nodes: [{
        id: "point", title: "示例", content: "", materials: [],
        tasks: [{ id: "a", title: "A" }, { id: "b", title: "B" }],
      }],
    }],
    teaching: {
      lessons, assignments: [], assignmentCoverages: [], assignmentDependencies: [], curriculumSequences: [],
      curriculumCoverages: lessons.map(({ id, courseId }) => ({
        lessonId: id, id: "placement-" + id, courseId, nodeId: "point", role: "introduce", order: 0,
      })),
    },
  };
  await classPlane("course", classStructure(map));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const choose = vi.fn();
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = async (practice: boolean, empty = false) => {
    await act(async () => root.render(<MemoryRouter><ClassCourseTree
      map={map} courseId="course" anchor="" detailOpen={false} memory={{}}
      choose={choose} close={vi.fn()} learned={new Set()}
      route={courseStops(map, new Set(), "preview")} taskStates={empty ? new Map() : undefined}
      progress={practice} milestones={relationView(map,new Map([["a","观察笔记"],["b","报告"]]),
        [{source:"a",target:"b"}],{states:empty?new Map():undefined})}
    /></MemoryRouter>));
    return [...host.querySelectorAll<HTMLButtonElement>(".st-layer-pair")];
  };
  try {
    const original=await render(false);
    const chapter=host.querySelector(".st-flat-title");
    expect(original).toHaveLength(lessons.length);
    for (const practice of [false,true,false,true]) {
      const cards = await render(practice);
      expect(host.querySelector(".st-flat-title")).toBe(chapter);
      expect(cards).toHaveLength(practice?2:lessons.length);
      expect(host.querySelectorAll(".st-dependency")).toHaveLength(practice?1:0);
      const places = coursePlacements(map);
      cards.forEach((card, index) => {
        const title=practice?["观察笔记","报告"][index]:"示例";
        expect(card.querySelector('.st-point-title strong')?.textContent).toBe(title);
        const name=card.getAttribute("aria-label");
        expect(name).toContain(title);
        expect(name).not.toContain("placement-");
        card.click();
        if(practice){
          expect(choose).toHaveBeenLastCalledWith("point",index?"b":"a");
          expect(name).not.toMatch(/第 .*版|保存|引用/);
        }else{
          expect(name).toContain("含里程碑");
          expect(name).toContain(`第 1 章 · 基础 · ${lessons[index].title} · 第 ${index + 1} 处`);
          expect(choose).toHaveBeenLastCalledWith(places[index].viewId);
        }
      });
    }
    choose.mockClear();
    const placeholders = await render(true, true);
    expect(placeholders).toHaveLength(0);
    expect(host.querySelector(".st-flat-title")).toBe(chapter);
    expect(host.querySelectorAll(".st-locate option")).toHaveLength(1);
    expect(choose).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("keeps independent task rows and link targets stable through filtering, deletion and undo",async()=>{
  const map:ClassCourseMap={title:"T",chapters:[{id:"c",title:"Chapter",nodes:[
    {id:"p",title:"Point",content:"",materials:[],tasks:["a","b","c"].map(id=>({id,title:id}))},
  ]}]};
  const layout=await classPlane("test",classStructure(map));
  const marks=new Map([["a","A"],["b","B"],["c","C"]]);
  const relation={source:"a",target:"c"};
  const view=relationView(map,marks,[relation]);
  const trace=relationView(map,marks,[relation],{chain:"c"});
  expect(trace.structure).toBe(view.structure);
  const {points,frames,dependencies}=milestonePlane(layout,view.structure);
  expect(points.map(p=>p.id)).toEqual(["a","b","c"]);
  expect(points[2].y+32).toBeLessThan(frames[0].y+frames[0].height/2);
  expect(layout.dependencies).toEqual([]);
  expect(dependencies).toMatchObject([{...relation,relation:"progress"}]);

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host=document.createElement("div");
  host.className="st-tree";
  const root=createRoot(host);
  const tools={labels:marks,connect:vi.fn(),remove:vi.fn()};
  try{
    await act(async()=>root.render(<MilestonePorts tools={tools} points={points} edges={dependencies}/>));
    const line=host.querySelector("polyline")!;
    act(()=>{line.dispatchEvent(new MouseEvent("click",{bubbles:true}));});
    act(()=>host.querySelector<HTMLButtonElement>(".st-link-delete")!.click());
    expect(tools.remove).toHaveBeenCalledExactlyOnceWith("a","c");
    expect(tools.connect).not.toHaveBeenCalled();
    act(()=>host.querySelector<HTMLButtonElement>(".st-link-notice button")!.click());
    expect(tools.connect).toHaveBeenCalledExactlyOnceWith("a","c");
    act(()=>host.querySelector<HTMLButtonElement>(".st-link-port")!.click());
    expect(host.querySelectorAll(".st-link-target")).toHaveLength(2);
    act(()=>{window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}));});
    expect(host.querySelector(".st-link-target")).toBeNull();
    expect(tools.connect).toHaveBeenCalledTimes(1);
  }finally{
    act(()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
