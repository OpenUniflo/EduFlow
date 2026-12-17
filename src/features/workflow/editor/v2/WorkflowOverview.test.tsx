import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { WorkflowOverview } from "./WorkflowOverview";

it("shows the task workflow name and description without a second navigation path", () => {
  const html = renderToStaticMarkup(<WorkflowOverview definition={{ name: "示例流程", description: "检查输入。" }} />);
  expect(html).toContain("<summary>流程说明</summary>");
  expect(html).toContain("<strong>示例流程</strong>");
  expect(html).toContain("<p>检查输入。</p>");
  expect(html).not.toMatch(/<a\b|<button\b|运行成功表示|回看动手任务/);
});

it("omits the description when the author left it blank", () => {
  const html = renderToStaticMarkup(<WorkflowOverview definition={{ name: "示例流程", description: " " }} />);
  expect(html).not.toContain("<p>");
});
