// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { PracticeDelivery } from "./model";
import { AnswerTask } from "./AnswerTask";

const {send} = vi.hoisted(()=>({send:vi.fn()}));
vi.mock("./client",()=>({classRequest:send,statusText:()=>"进行中"}));
vi.mock("./PublishPanel",()=>({TaskBrief:()=>null}));
beforeEach(() => { send.mockReset(); });

it("isolates drafts and retries the exact answer with one request ID until the learner edits it",async()=>{
  const delivery:PracticeDelivery={
    id:"d",releaseId:"v1",revision:1,className:"Sample",started:true,blocked:null,history:[],latest:null,
    task:{mode:"instruction",id:"a",title:"Task",courseId:"course",courseTitle:"Sample",
      description:"",expectedOutput:"",acceptanceCriteria:[],requirements:[],workflowTemplateId:"",
      knowledge:[],materials:[],prerequisites:[],minimumRuns:0,cases:[]},
  };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  const root=createRoot(host);
  const render=(owner:string,releaseId="v1")=>act(async()=>root.render(<MemoryRouter>
    <AnswerTask key={owner+releaseId} owner={owner} d={{...delivery,releaseId}} close={()=>{}} recheck={()=>{}}/>
  </MemoryRouter>));
  const text=()=>host.querySelector("textarea")!;
  const edit=(value:string)=>act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(text(),value);
    text().dispatchEvent(new Event("input",{bubbles:true}));
  });
  const review=()=>act(async()=>{
    host.querySelector("form")!.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));
  });
  const submit=async(count:number)=>{
    await review();
    expect(send).toHaveBeenCalledTimes(count-1);
    await act(async()=>{
      host.querySelector<HTMLButtonElement>("dialog .ef-ui-btn--primary")!.click();
      await vi.waitFor(()=>expect(send).toHaveBeenCalledTimes(count));
    });
  };
  try {
    await render("one");
    await edit("Draft");
    await render("two");
    expect(text().value).toBe("");
    await render("one","v2");
    expect(text().value).toBe("");
    await render("one");
    expect(text().value).toBe("Draft");
    expect(send).not.toHaveBeenCalled();
    await review();
    expect(host.querySelector("dialog")?.textContent).toContain("Draft");
    await act(async()=>host.querySelector<HTMLButtonElement>("dialog .ef-ui-btn--secondary")!.click());
    expect(send).not.toHaveBeenCalled();
    expect(text().value).toBe("Draft");
    send.mockRejectedValue(new Error("Timeout"));
    await submit(1);
    expect(host.textContent).toContain("暂时无法确认提交结果");
    await render("two");
    await render("one");
    await submit(2);
    expect(host.textContent).toContain("暂时无法确认提交结果");
    expect(send.mock.calls[0][2]).toMatchObject({releaseId:"v1",artifact:{version:2,response:{kind:"answer",text:"Draft"}}});
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    await render("one");
    await edit("Changed");
    await submit(3);
    expect(host.textContent).toContain("暂时无法确认提交结果");
    expect(send.mock.calls[2][2].requestId).not.toBe(send.mock.calls[0][2].requestId);
  } finally {
    await act(async()=>root.unmount());
    sessionStorage.clear();
    vi.unstubAllGlobals();
  }
});

it("keeps withdrawn receipts readable and withdraws the selected older receipt, not the accepted one",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  send.mockResolvedValue({withdrawn:true});
  const host=document.createElement("div");
  const root=createRoot(host);
  const history=[
    {id:"accepted",status:"accepted"},{id:"previous",status:"needs_revision"},
    {id:"gone",status:"submitted",withdrawn_at:"2026-01-01"},
  ].map(row=>({...row,created_at:"2026-01-01",metrics:{}}));
  const delivery={id:"d",releaseId:"r",started:true,history,latest:history[0],
    task:{id:"t",title:"Sample",mode:"instruction",courseId:"c"}} as unknown as PracticeDelivery;
  try {
    await act(async()=>root.render(<MemoryRouter><AnswerTask owner="owner" d={delivery} close={()=>{}} recheck={()=>{}}/></MemoryRouter>));
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.querySelectorAll("a")).toHaveLength(3);
    const actions=Array.from(host.querySelectorAll("button")).filter(b=>b.textContent==="撤回提交");
    expect(actions).toHaveLength(2);
    await act(async()=>actions[1].click());
    expect(send).not.toHaveBeenCalled();
    expect(host.querySelector("dialog")?.textContent).toContain("下游作品");
    await act(async()=>host.querySelector<HTMLButtonElement>("dialog .ef-confirm-danger")!.click());
    expect(send).toHaveBeenCalledExactlyOnceWith("withdraw",{},{id:"previous",source:"panel"});
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});

it("does not replay an uncertain submission before a delivery recheck and a fresh confirmation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const recheck = vi.fn();
  const delivery = { id:"offline", releaseId:"edition", started:true, history:[], latest:null, revision:2,
    task:{id:"t",title:"Sample",mode:"instruction",courseId:"c"} } as unknown as PracticeDelivery;
  const render = () => act(async()=>root.render(<MemoryRouter>
    <AnswerTask d={{...delivery}} owner="student" close={()=>{}} recheck={recheck} />
  </MemoryRouter>));
  const submit = () => host.querySelector<HTMLButtonElement>("form button")!;
  const confirm = () => host.querySelector<HTMLButtonElement>("dialog .ef-ui-btn--primary")!;
  try {
    sessionStorage.setItem(JSON.stringify(["class-answer","student","offline","edition"]), JSON.stringify({note:"保留我的回答",link:""}));
    send.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce({ id:"receipt" });
    await render();
    await act(async()=>submit().click());
    await act(async()=>{confirm().click(); await vi.waitFor(()=>expect(recheck).toHaveBeenCalledOnce());});
    expect(submit().disabled).toBe(true);
    expect(host.textContent).not.toContain("Failed to fetch");
    await render();
    expect(host.querySelector("textarea")!.value).toBe("保留我的回答");
    expect(submit().disabled).toBe(false);
    await act(async()=>submit().click());
    expect(send).toHaveBeenCalledTimes(1);
    await act(async()=>{confirm().click(); await vi.waitFor(()=>expect(send).toHaveBeenCalledTimes(2));});
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  }
});
