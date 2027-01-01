import { describe, expect, it } from "vitest";
import { withTaskSources, classDeliveryItems, classPortfolioItems, portfolioSearchText, portfolioStatus } from "./WorkflowLibraryPage";

type ReceiptStatus = "submitted" | "accepted" | "needs_revision";
const base = {
  id: "receipt-1",
  delivery: "delivery-old",
  classId: "class-1",
  courseId: "course-1",
  taskId: "task-1",
  course: "财务制度工作流实训",
  title: "差旅报销预审",
  className: "财务制度实训一班",
  revision: 5,
  attempt: 1,
  status: "accepted" as ReceiptStatus,
  time: "2026-12-10T02:00:00.000Z",
};

function receipt(overrides: Partial<typeof base> & { withdrawnAt?: string | null } = {}) {
  return {...base, ...overrides};
}

describe("class task cards in Works", () => {
  it("keeps one card and lets the current delivery's withdrawal supersede an earlier pass", () => {
    const items = classPortfolioItems([
      receipt({id: "old", delivery: "delivery-old"}),
      receipt({id: "new", delivery: "delivery-new", status: "submitted", time: "2026-12-11T02:00:00.000Z", withdrawnAt: "2026-12-12T02:00:00.000Z"}),
    ]);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({updatedAt: "2026-12-12T02:00:00.000Z", submittedAt: "2026-12-11T02:00:00.000Z", attemptNumber: 1});
    expect(items[0].classTask).toMatchObject({deliveryId: "delivery-new", withdrawnAt: "2026-12-12T02:00:00.000Z"});
    expect(portfolioStatus(items[0])).toEqual({label: "已撤回", tone: "quiet"});

    const search = portfolioSearchText(items[0]);
    expect(search).toContain("已撤回");
    expect(search).toContain("2026-12-12");
    expect(search).not.toContain("已通过");
    expect(search).not.toContain("待评价");
  });

  it("uses the latest valid attempt in the current delivery when a later attempt was withdrawn", () => {
    const items = classPortfolioItems([
      receipt({id: "old", delivery: "delivery-old"}),
      receipt({id: "kept", delivery: "delivery-new", status: "needs_revision", time: "2026-12-11T02:00:00.000Z", attempt: 1}),
      receipt({id: "withdrawn", delivery: "delivery-new", status: "submitted", time: "2026-12-11T03:00:00.000Z", attempt: 2, withdrawnAt: "2026-12-12T02:00:00.000Z"}),
    ]);

    expect(items).toHaveLength(1);
    expect(items[0].classTask).toMatchObject({deliveryId: "delivery-new", withdrawnAt: null});
    expect(items[0].updatedAt).toBe("2026-12-11T02:00:00.000Z");
    expect(portfolioStatus(items[0])).toEqual({label: "需修改", tone: "warn"});
    expect(portfolioSearchText(items[0])).not.toContain("已撤回");
  });

  it("shows a current valid resubmission after an earlier withdrawal", () => {
    const items = classPortfolioItems([
      receipt({id: "withdrawn", delivery: "delivery-new", status: "submitted", time: "2026-12-11T02:00:00.000Z", withdrawnAt: "2026-12-11T03:00:00.000Z"}),
      receipt({id: "again", delivery: "delivery-new", status: "submitted", time: "2026-12-12T02:00:00.000Z", attempt: 2}),
    ]);

    expect(portfolioStatus(items[0]).label).toBe("待评价");
    expect(items[0].classTask?.withdrawnAt).toBeNull();
    expect(portfolioSearchText(items[0])).not.toContain("已撤回");
  });
});

it("matches the visible date and status on a non-class submission",()=>{
  const [item]=classPortfolioItems([receipt()]);
  const time=new Date(item.updatedAt);
  const visible=[time.getMonth()+1,time.getDate()].map(n=>String(n).padStart(2,"0")).join("-")+" "+
    [time.getHours(),time.getMinutes()].map(n=>String(n).padStart(2,"0")).join(":");
  const search=portfolioSearchText({...item,classTask:undefined});
  expect(search).toContain(visible);
  expect(search).toContain("已通过");
});

describe("issued classroom tasks",()=>{
  const row = {classId:base.classId,courseId:base.courseId,taskId:base.taskId,className:base.className,title:base.title,courseTitle:base.course,
    revision:5,started:false,latest:null,publishedAt:base.time,id:"current",roundNumber:2};
  it("links a withdrawn receipt without replacing the current task or crossing classes",()=>{
    const [current, other] = classDeliveryItems([row, {...row,id:"other",classId:"other"}], [
      receipt({id:"withdrawn",delivery:row.id,withdrawnAt:base.time}),
    ]);
    expect(current.classTask).toMatchObject({delivery:row,receiptId:"withdrawn",withdrawnAt:base.time});
    expect(portfolioStatus(current).label).toBe("待完成");
    expect(portfolioSearchText(current)).toContain("上次提交已撤回");
    expect(other.classTask?.receiptId).toBeUndefined();
    expect(portfolioSearchText(other)).not.toContain("撤回");
  });
  it("prefers the effective receipt over stale withdrawal metadata",()=>{
    const latest = {id:"again",status:base.status,created_at:base.time,feedback:null,
      metrics:{runs:1,calls:1,tokens:1,cases:1,missingReceipts:0,medianMs:1}};
    const [current] = classDeliveryItems([{...row,latest}], [
      receipt({id:"withdrawn",delivery:row.id,withdrawnAt:base.time}),
    ]);
    expect(current.classTask).toMatchObject({receiptId:"again",withdrawnAt:null});
    expect(portfolioSearchText(current)).not.toContain("撤回");
  });
  it("shows an untouched current round even after later work in an earlier round",()=>{
    const items=classDeliveryItems([row,{...row,id:"delivery-old",roundNumber:1,started:true,publishedAt:"2026-12-12T02:00:00Z"}],
      [receipt({time:"2026-12-13T02:00:00Z"})]);
    expect(items).toHaveLength(1);
    expect(items[0].classTask?.deliveryId).toBe("current");
    expect(portfolioStatus(items[0]).label).toBe("待完成");
    expect(items[0].submittedAt).toBeUndefined();
    expect(portfolioSearchText(items[0])).toContain("第 2 轮");
  });
  it("keeps a receipt-only card outside active classes without replacing the live task",()=>{
    const items=classDeliveryItems([row],[receipt(),{...receipt({classId:"former",id:"historic"}),mode:"instruction"}]);
    expect(items).toHaveLength(2);
    expect(items[0].classTask?.receiptId).toBeUndefined();
    expect(items[1].classTask).toMatchObject({receiptId:"historic",deliveryId:"delivery-old"});
    expect(items[1].content?.kind).toBe("answer");
    expect(classDeliveryItems([], [receipt({withdrawnAt:base.time})])[0].classTask?.withdrawnAt).toBe(base.time);
  });
  it("keeps classes and courses separate, including tasks with no receipts",()=>{
    const items=classDeliveryItems([{...row,started:true},{...row,id:"other",classId:"other"},{...row,id:"third",courseId:"other"}],[]);
    expect(items.map(x=>portfolioStatus(x).label)).toEqual(["进行中","待完成","待完成"]);
  });
});

it("identifies a preset by its task binding even when works have the same title", () => {
  const items = ["copy", "personal"].map(workflowId => ({
    workflowId, name: "练习", revision: 1, description: "", updatedAt: base.time
  }));
  const result = withTaskSources(items, [], { task: { id: "copy", title: "题目", preset: true } });
  expect(result[0].sourceName).toBe("教师预设任务副本 · 题目");
  expect(result[1]).toEqual(items[1]);
  expect(withTaskSources(items, [], {})).toEqual(items);
});
