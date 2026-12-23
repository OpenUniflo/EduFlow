import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CourseNodeReading } from "@/features/course/classroom/CourseNodeReading";
import type { ClassCourseMap, CourseMapNode } from "@/features/course/classroom/courseMap";

const reading: CourseMapNode = {
  id: "point", title: "Sample", content: "Read first", readingRequired: true,
  minimumReadingSeconds: 15, tasks: [], materials: [],
};
const task = { id: "exercise", title: "Practice" };
function render(node: CourseMapNode, preview = false, expanded = false) {
  const prior = { ...reading, id: "prior", title: "Earlier" };
  const map: ClassCourseMap = {
    title: "Sample course", chapters: [{ id: "ch", title: "Chapter", nodes: [prior, node] }],
    relations: expanded ? [{ id: "edge", source: prior.id, target: node.id }] : [],
  };
  return renderToStaticMarkup(<CourseNodeReading
    map={map} node={node} openNode={() => {}} openTask={() => {}}
    readingConfirmation={preview ? undefined : <button>Confirm reading</button>}
    activities={expanded ? <button>Exercise steps</button> : <></>}
  />);
}

describe("A13 shared course reading sections", () => {
  it("shows only the reading and its confirmation, with an inert requirement in preview", () => {
    const html = render(reading);
    expect(html.match(/<section>/g)).toHaveLength(1);
    expect(html).not.toMatch(/实践任务|关联材料|前置学习点/);
    expect(html.indexOf("Read first")).toBeLessThan(html.indexOf("Confirm reading"));
    const preview = render(reading, true);
    expect(preview).toContain("最低阅读 15 秒");
    expect(preview).not.toContain("Confirm reading");
  });

  it("omits empty reading sections even with an empty activity fragment", () => {
    const html = render({ ...reading, content: " ", readingRequired: false, tasks: [task] });
    expect(html).toContain("实践任务 · 1");
    expect(html).not.toMatch(/学习内容|Confirm reading|关联材料|前置学习点/);
  });

  it("renders additions once in reading, activity and practice order", () => {
    const html = render({ ...reading, tasks: [task], materials: [
      { id: "material", title: "Guide", content: "Sample text" },
    ] }, false, true);
    const labels = ["Read first", "Confirm reading", "Exercise steps", "Guide", "Practice", "Earlier"];
    for (const label of labels) expect(html.split(label)).toHaveLength(2);
    const order = labels.map(label => html.indexOf(label));
    expect(order).toEqual([...order].sort((a,b) => a-b));
  });
});
