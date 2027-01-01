// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { ClassCourseTree } from "./ClassCourseTree";
import { classPlane, classStructure } from "./classPlane";
import type { ClassCourseMap } from "./courseMap";
import { coursePlacements } from "./coursePlacements";
import { courseStops } from "./courseStops";

vi.mock("@/shared/browser/webgl", () => ({ hasWebGL2: () => false }));

it("keeps every placement and title stable, removing unmarked targets from the milestone view", async () => {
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
      displayOutputs={new Map([
        ["a",{title:"观察笔记",task:"A",version:"第 2 版",saved:true}],
        ["b",{title:"报告",task:"B",version:"未保存",saved:false}],
      ])}
      outputCounts={new Map()} connections={practice ? [] : undefined}
    /></MemoryRouter>));
    return [...host.querySelectorAll<HTMLButtonElement>(".st-layer-pair")];
  };
  try {
    const original=await render(false);
    const chapter=host.querySelector(".st-flat-title");
    const content=original.map(card=>card.querySelector(".st-point-outputs"));
    for (const practice of [false,true,false,true]) {
      const cards = await render(practice);
      expect(cards).toHaveLength(lessons.length);
      const title = "示例";
      expect(host.querySelector(".st-flat-title")).toBe(chapter);
      const places = coursePlacements(map);
      cards.forEach((card, index) => {
        expect(card).toBe(original[index]);
        expect(card.querySelector(".st-point-outputs")).toBe(content[index]);
        expect(card.querySelector('.st-point-title strong')?.textContent).toBe(title);
        const name = card.getAttribute("aria-label");
        expect(name).toContain(title);
        if(practice){
          const rows=card.querySelectorAll('.st-mark-row');
          expect(rows).toHaveLength(2);
          expect(rows[1].textContent).toContain("报告未保存");
          expect(name).toContain("第 2 版");
          expect(name).toContain("报告");
        } else expect(name).toContain("含里程碑");
        expect(name).toContain(`第 1 章 · 基础 · ${lessons[index].title} · 第 ${index + 1} 处`);
        expect(name).not.toContain("placement-");
        card.click();
        expect(choose).toHaveBeenLastCalledWith(places[index].viewId);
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
