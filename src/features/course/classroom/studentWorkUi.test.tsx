import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PracticeTask } from "./model";
import { CaseProgress } from "./TaskScreen";

const task: PracticeTask = {
  id: "task",
  courseId: "course",
  courseTitle: "Course",
  title: "Task",
  description: "Do the task",
  expectedOutput: "Output",
  acceptanceCriteria: ["Criterion"],
  requirements: [],
  workflowTemplateId: "template",
  knowledge: [],
  materials: [],
  prerequisites: [],
  minimumRuns: 2,
  cases: [
    { id: "case-a", name: "A", input: { seed: 1 } },
    { id: "case-b", name: "B", input: { seed: 2 } },
  ],
};

describe("case progress primary action", () => {
  it("keeps the teacher preview action", () => {
    const html = renderToStaticMarkup(
      <CaseProgress preview task={task} counts={[0, 0]} open={() => undefined} />,
    );
    expect(html).toContain("查看起步工作流");
  });

  it("drops the duplicate open-workflow action but keeps per-case runs", () => {
    const html = renderToStaticMarkup(
      <CaseProgress
        suppressPrimary
        task={task}
        counts={[0, 0]}
        open={() => undefined}
      />,
    );
    expect(html).not.toContain("打开工作流");
    expect(html.match(/运行此案例/g)).toHaveLength(2);
  });
});
