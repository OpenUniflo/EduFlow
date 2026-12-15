import { describe, expect, it } from "vitest";
import type { WorkflowSummaryV2 } from "@/features/workflow/domain/v2/types";
import {
  collectStudentWorks,
  loadBrowserStudentWorks,
  loadServerStudentWorks,
  loadStudentWorkSummary,
  pageStudentWorks,
  STUDENT_WORK_PAGE_SIZE,
  studentWorkMeta,
} from "./studentWorks";
import type { ClassReceiptSummary } from "./receiptLinks";

function summary(
  workflowId: string,
  overrides: Partial<WorkflowSummaryV2> = {},
): WorkflowSummaryV2 {
  return {
    workflowId,
    name: workflowId,
    revision: 1,
    description: "",
    updatedAt: "2026-12-10T00:00:00.000Z",
    ...overrides,
  };
}

function receipt(
  overrides: Partial<ClassReceiptSummary> = {},
): ClassReceiptSummary {
  return {
    id: "receipt-1",
    delivery: "delivery-1",
    classId: "class-1",
    courseId: "course-1",
    taskId: "task-1",
    course: "课程",
    title: "任务",
    className: "一班",
    revision: 2,
    attempt: 1,
    status: "accepted",
    time: "2026-12-10T00:00:00.000Z",
    workflows: [
      {
        workflowId: "submitted-work",
        name: "提交作品",
        revision: 4,
        runId: "run-1",
        caseId: "case-1",
      },
    ],
    ...overrides,
  };
}

describe("student work collection", () => {
  it("walks every server page and filters archived works", async () => {
    const all = Array.from({ length: 30 }, (_, index) =>
      summary(`work-${index + 1}`),
    );
    all[3] = summary("archived", { archived: true });
    const pages: Record<number, WorkflowSummaryV2[]> = {
      1: all.slice(0, 24),
      2: all.slice(24),
    };
    const calls: number[] = [];
    const loaded = await loadServerStudentWorks({
      async listPage(query) {
        calls.push(query.page);
        return {
          items: pages[query.page] ?? [],
          total: all.length,
          page: query.page,
          pageSize: query.pageSize,
        };
      },
    });
    expect(calls).toEqual([1, 2]);
    expect(loaded).toHaveLength(29);
    expect(loaded.map((item) => item.workflowId)).not.toContain("archived");
  });

  it("searches the whole collection and paginates past 24", () => {
    const items = Array.from({ length: 30 }, (_, index) =>
      summary(`work-${index + 1}`, {
        name: index === 27 ? "月末结账流程" : `流程 ${index + 1}`,
      }),
    );
    expect(pageStudentWorks(items, "", 1, STUDENT_WORK_PAGE_SIZE).items)
      .toHaveLength(24);
    const second = pageStudentWorks(items, "", 2, STUDENT_WORK_PAGE_SIZE);
    expect(second.items).toHaveLength(6);
    expect(second).toMatchObject({ page: 2, pages: 2, total: 30 });
    const found = pageStudentWorks(items, "结账", 1, STUDENT_WORK_PAGE_SIZE);
    expect(found.items.map((item) => item.workflowId)).toEqual(["work-28"]);
    expect(found.total).toBe(1);
  });

  it("uses the browser portfolio so submitted and local works share one list", async () => {
    const api = {
      async portfolioWorkflows(submitted: WorkflowSummaryV2[]) {
        return [
          ...submitted,
          summary("local-work", { revision: 6, nodeCount: 8 }),
          summary("archived-local", { archived: true }),
        ];
      },
    };
    const works = await loadBrowserStudentWorks(api, [receipt()]);
    expect(works.map((item) => item.workflowId)).toEqual([
      "submitted-work",
      "local-work",
    ]);
    expect(works.find((item) => item.workflowId === "submitted-work"))
      .toMatchObject({ name: "提交作品", revision: 4 });
    expect(works.find((item) => item.workflowId === "submitted-work")?.sourceName)
      .toContain("题面 v2");
  });

  it("keeps local works usable when the remote receipt read fails", async () => {
    const api = {
      async listPage() {
        throw new Error("server must not be used in the browser branch");
      },
      async portfolioWorkflows(submitted: WorkflowSummaryV2[]) {
        expect(submitted).toEqual([]);
        return [summary("local-work")];
      },
    };
    const loaded = await collectStudentWorks({
      api: api as never,
      browser: true,
      readReceipts: async () => {
        throw new Error("offline");
      },
    });
    expect(loaded.items.map((item) => item.workflowId)).toEqual(["local-work"]);
    expect(loaded.warning).toContain("本机作品");
  });

  it("readably distinguishes same-name works by revision and source", () => {
    const one = summary("work-1", {
      name: "我的流程", revision: 2, sourceName: "一班 · 题面 v3 · 课程",
    });
    const two = summary("work-2", {
      name: "我的流程", revision: 5, sourceName: "二班 · 题面 v4 · 课程",
    });
    expect(studentWorkMeta(one)).toContain("v2");
    expect(studentWorkMeta(one)).toContain("一班");
    expect(studentWorkMeta(two)).toContain("v5");
    expect(studentWorkMeta(two)).toContain("二班");
    expect(studentWorkMeta(one)).not.toBe(studentWorkMeta(two));
  });

  it("resolves a historical work's real name and revision after reload", async () => {
    const loaded = await loadStudentWorkSummary({
      async get() {
        return {
          definition: {
            workflowId: "historical-work",
            revision: 7,
            name: "期末汇总工作流",
            description: "历史提交的作品",
          },
        } as never;
      },
    }, "historical-work");
    expect(loaded).toEqual({
      workflowId: "historical-work",
      revision: 7,
      name: "期末汇总工作流",
      description: "历史提交的作品",
    });
  });
});
