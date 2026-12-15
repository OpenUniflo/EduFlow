import { it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parseResultPresentation } from "@/shared/workflow/resultPresentation";
import { FinalRunResult, presentRunResult } from "./RunOutput";
import { selectRows, tableCsv } from "./resultRows";
import { gridRows } from "./resultContent";
import type { JsonValue } from "../../domain/v2/types";
function render(data: JsonValue, mode?: string) {
  return renderToStaticMarkup(
    <FinalRunResult
      result={presentRunResult({
        status: "success",
        statusText: "完成",
        value: { data },
        presentation: parseResultPresentation({ mode, field: "data" }),
      })}
    />,
  );
}
it("uses the same controls for GFM tables, preserves code and disallows active HTML", () => {
  const html = render(
    "# 报告\n\n|a|a|\n|---|---|\n|1|2|\n\n~~~js\ntrue\n~~~\n\n<script>bad()</script>\n\n![图](https://cdn.example.org/a.png)",
    "markdown",
  );
  expect(html).toContain("复制代码");
  expect(html).toContain("导出 CSV");
  expect(html).toContain("a (2)");
  expect(html).not.toMatch(/<img|<script|bad\(\)/);
  expect(
    gridRows([
      ["x", "x"],
      ["1", "2", "3"],
    ]).columns,
  ).toEqual(["x", "x (2)", "列 3"]);
});
it("keeps large reports paged and searches inside nested cells", () => {
  const data = Array.from({ length: 1000 }, (_, i) => ({
    ...Object.fromEntries(Array.from({ length: 14 }, (_, j) => ["k" + j, j])),
    detail: { tag: "needle-" + i },
  }));
  const html = render(data);
  expect(html).toContain("k13");
  expect(html.match(/<tr>/g)).toHaveLength(21);
  expect(selectRows(data, "needle-999")).toHaveLength(1);
  expect(tableCsv(data, ["detail"])).toContain("needle-999");
});
it("supports structured and media presentation with safe mismatch handling", () => {
  expect(render({ items: [1, 2] }, "structured")).toContain("复制 JSON");
  expect(render("https://media.example.org/demo.mp4", "media")).toContain(
    "播放视频",
  );
  expect(
    render("https://u:p@media.example.org/demo.mp4", "media"),
  ).not.toContain("播放视频");
  expect(render("no table", "table")).toContain("按实际类型");
  expect(
    render([
      { title: "Title", content: "Hello", url: "https://docs.example.org" },
    ]),
  ).toContain("查看正文");
  expect(render([{ a: 1 }, { b: 2 }])).toContain("搜索结构化数据");
});
it("never loads linked media automatically and preserves file identity", () => {
  for (const ext of [
    "png",
    "mp3",
    "mp4",
    "pdf",
    "txt",
    "csv",
    "docx",
    "xlsx",
  ]) {
    const html = render("https://cdn.example.org/data." + ext);
    expect(html).toContain("cdn.example.org");
    expect(html).not.toMatch(/<(img|audio|video|iframe)/);
    expect(html.includes("预览文件")).toBe(["txt", "csv", "pdf"].includes(ext));
  }
  const file = {
    kind: "workflow-file",
    id: "1",
    mime: "text/plain",
    size: 1024,
    name: "test.txt",
    sha256: "abc",
  };
  expect(render(file)).toContain("预览文件");
});
