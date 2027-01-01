// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { SubmittedWorkRoute } from "./SubmittedWorkRoute";
import { SubmissionsPage } from "./TeacherWork";
import { useActivationGuard } from "@/shared/ui/useActivationGuard";
import { RoundContext } from "./TaskRound";
import { SubmissionHistory } from "./SubmissionHistory";
import type { PracticeDelivery } from "./model";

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

it("returns once to the original round after a double click and a reordered teacher queue",async()=>{
  const group={id:"group",courseId:"course",taskId:"task",taskTitle:"Sample task",revision:1};
  const groups=[group,{...group,id:"next",taskId:"other",taskTitle:"Next task"}];
  const row={version:1,student:"Sample",latest:{id:"second",status:"submitted",review:{canGrade:true}}};
  read.mockImplementation(action=>({data:action==="groups"?{groups}:action==="roster"?
    {rows:[row],requirements:{}}:{submission:{...row.latest,created_at:"2026-10-01",response:{text:"Answer"}},
      student:"Sample",versions:[],task:{title:"Sample"},revision:1}}));
  function Review(){
    return useLocation().pathname==="/teaching/submissions" ? <SubmissionsPage owner="teacher"/> :
      <SubmittedWorkRoute teacher owner="teacher" submissionId="second"/>;
  }
  const host=document.createElement("div");
  const root=createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("scrollTo",vi.fn());
  try{
    await act(async()=>root.render(<MemoryRouter initialEntries={["/teaching/submissions"]}>
      <Review/>
    </MemoryRouter>));
    const link=host.querySelector(".cw-review-link")!;
    await act(async()=>{
      for(const detail of [1,2])link.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true,detail,clientX:300}));
    });
    expect(host.querySelector(".cw-receipt-answer")?.textContent).toContain("Answer");
    groups.reverse();
    await act(async()=>host.querySelector<HTMLButtonElement>(".cw-receipt-nav button")!.click());
    expect(host.querySelector(".cw-review-link")?.textContent).toBe("批阅");
    expect(host.querySelector(".cw-teaching-header")?.textContent).toContain("Sample task");
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});

it("treats reopening a receipt after cancelling draft replacement as a new gesture", async()=>{
  const reuse=vi.fn();
  vi.stubGlobal("scrollBy",vi.fn());
  const submission={id:"old",delivery_id:"new",created_at:"2026-01-01",withdrawn_at:"2026-01-02",
    status:"submitted",response:{text:"Past answer"}};
  const delivery={id:"new",releaseId:"release",started:true,history:[submission],
    task:{title:"Sample",mode:"instruction"}} as unknown as PracticeDelivery;
  read.mockImplementation((action)=>({data:action==="my-receipts"?{receipts:[]}:
    {submission,releaseId:"release",versions:[submission],revision:1,task:delivery.task}}));
  function Flow(){
    const id=new URLSearchParams(useLocation().search).get("receipt");
    const acceptBack=useActivationGuard(id);
    return <RoundContext.Provider value={{items:[],open:vi.fn(),acceptBack}}>
      {id?<SubmittedWorkRoute owner="user" expectedDelivery="new" submissionId={id}/>:
        <SubmissionHistory owner="user" d={delivery} onReuse={reuse} onWithdraw={vi.fn()}/>}
    </RoundContext.Provider>;
  }
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  const root=createRoot(host);
  const click=async(selector:string,x:number)=>{
    const event=new MouseEvent("click",{bubbles:true,cancelable:true,detail:1,clientX:x,clientY:100,button:0});
    Object.defineProperty(event,"timeStamp",{value:performance.now()});
    await act(async()=>{host.querySelector(selector)!.dispatchEvent(event);});
  };
  try {
    await act(async()=>root.render(<MemoryRouter><Flow/></MemoryRouter>));
    for(let turn=1;turn<=2;turn++){
      await click(".cw-attempt-link",300);
      await click(".cw-receipt-tools button",740);
      expect(window.scrollBy).toHaveBeenCalledTimes(turn);
      expect(reuse).toHaveBeenCalledTimes(turn);
      expect(reuse).toHaveBeenLastCalledWith("old");
    }
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
