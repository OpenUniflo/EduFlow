import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PracticeTask } from "./model";
import { CaseProgress } from "./TaskScreen";
import {createWorkflowV2} from "@/features/workflow/domain/v2/factory";
import {verifyWorkChoice} from "./taskReview";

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

it("rejects a stale, archived or incompatible work before switching the draft",()=>{
  const definition={...createWorkflowV2(),workflowId:"candidate",revision:3,
    inputSchema:{type:"object",properties:{seed:{type:"number"}}}};
  expect(()=>verifyWorkChoice(task,{definition},"candidate",3)).not.toThrow();
  expect(()=>verifyWorkChoice(task,{definition},"candidate",2)).toThrow("版本已变化");
  expect(()=>verifyWorkChoice(task,{definition,archived:true},"candidate",3)).toThrow("不可用");
  expect(()=>verifyWorkChoice(task,{definition},"other",3)).toThrow("版本已变化");
  expect(()=>verifyWorkChoice(task,{definition:{...definition,inputSchema:{type:"string"}}},"candidate",3)).toThrow("不匹配");
});

describe("case progress primary action", () => {
  it("keeps the teacher preview action", () => {
    const html = renderToStaticMarkup(
      <CaseProgress preview task={task} counts={[0, 0]} open={() => undefined} />,
    );
    expect(html).toContain("查看起步工作流");
  });

  it("waits for required upstream fields before opening any case", () => {
    const render = (fields: string[]) => renderToStaticMarkup(
      <CaseProgress suppressPrimary task={task} counts={[1, 0]} open={() => undefined} missingInputs={fields} />,
    );
    const pending = render(["left", "right"]);
    expect(pending).toContain("left、right");
    expect(pending.match(/disabled=""/g)).toHaveLength(2);
    expect(render(["right"])).not.toContain("left");
    expect(render([])).not.toContain("disabled");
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
