// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { SubmittedWorkRoute } from "./SubmittedWorkRoute";

const { read } = vi.hoisted(() => ({read: vi.fn()}));
vi.mock("./client", () => ({useClassData: read, statusText: (value:string) => value}));
vi.mock("./PublishPanel", () => ({TaskBrief: () => null}));
vi.mock("./SubmittedWorkflow", () => ({SubmittedInputs: () => null, SubmittedWorkflow: () => null}));
vi.mock("./SubmissionGrade", () => ({SubmissionGrade: () => null}));

const current = {id:"second", delivery:"new", courseId:"course", classId:"room", taskId:"task",
  attempt:2, revision:3, status:"accepted"};
const previous = {...current, id:"first", delivery:"old", attempt:1, revision:2, status:"needs_revision"};

function Screen({teacher}:{teacher:boolean}) {
  const {pathname, search, state} = useLocation();
  return <>
    <output>{pathname + search + "|" + state?.receiptOrigin}</output>
    <SubmittedWorkRoute owner="sample" submissionId="second" teacher={teacher}/>
  </>;
}

it.each([
  ["answer", "/classwork/old/course?task=old&receipt=first"],
  ["workflow", "/works/sample-work?submission=first&run=sample-run"],
  ["teacher", "/teaching/submissions/first?group=sample&review=1"],
])("selects the authorized %s version and preserves the return destination", async (mode, path) => {
  const teacher = mode === "teacher";
  const first = mode === "workflow"
    ? {...previous, workflows:[{workflowId:"sample-work", runId:"sample-run"}]} : previous;
  const versions = [current, first];
  const entry = {submission:{id:"second", delivery_id:"new", response:{text:"Second answer"},
    status:"accepted",created_at:"2026-10-01T00:00:00Z",feedback:"Complete",withdrawn_at:mode==="answer"?"2026-10-02T00:00:00Z":null},
    task:{title:"Sample"}, versions:teacher ? versions : [current], student:"Sample", revision:3};
  read.mockImplementation((action, _params, _generation, enabled) => ({
    data: !enabled ? undefined : action === "my-receipts"
      ? {receipts:[...versions, {...first, id:"other", classId:"another"}]} : entry,
  }));
  const host = document.createElement("div");
  const root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    const origin = teacher ? "review" : "works";
    await act(async()=>root.render(<MemoryRouter initialEntries={[{
      pathname:"/sample", search:"?group=sample", state:{receiptOrigin:origin},
    }]}><Screen teacher={teacher}/></MemoryRouter>));
    expect(host.querySelector(".cw-receipt-answer")?.textContent).toContain("Second answer");
    expect(host.querySelector<HTMLDetailsElement>(".cw-receipt-brief")?.open).toBe(false);
    expect(host.querySelector(".cw-receipt-note")!==null).toBe(mode==="answer");
    if(mode==="workflow")expect(host.querySelector(".cw-receipt-feedback")?.textContent).toContain("Complete");
    expect(host.textContent).not.toContain("用作草稿");
    const select = host.querySelector("select")!;
    expect([...select.options].map(option=>option.value)).toEqual(["second","first"]);
    expect(select.value).toBe("second");
    expect(host.querySelector("textarea")).toBeNull();
    await act(async()=>{
      select.value="first";
      select.dispatchEvent(new Event("change",{bubbles:true}));
    });
    expect(host.querySelector("output")?.textContent).toBe(path+"|"+origin);
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});

it("refuses a stale explicit run even for a valid answer receipt",async()=>{
  read.mockReturnValue({data:{submission:{id:"second",response:{text:"Confidential answer"}},versions:[]}});
  const host=document.createElement("div");
  const root=createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  try {
    await act(async()=>root.render(<MemoryRouter initialEntries={["/work?run=stale"]}>
      <Screen teacher={true}/></MemoryRouter>));
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/运行不存在/);
    expect(host.textContent).not.toContain("Confidential answer");
    expect(host.querySelector("output")?.textContent).toContain("run=stale");
  }finally{
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
