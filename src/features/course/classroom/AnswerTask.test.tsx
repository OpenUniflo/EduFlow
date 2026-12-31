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
const confirmation = () => document.querySelector<HTMLDialogElement>("dialog")!;
function decide(label:string) {
  const button=Array.from(confirmation().querySelectorAll("button")).find(item=>item.textContent===label);
  expect(button).toBeDefined();
  return act(async()=>button!.click());
}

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
  const recheck=vi.fn();
  const render=(owner:string,releaseId="v1")=>act(async()=>root.render(<MemoryRouter>
    <AnswerTask key={owner+releaseId} owner={owner} recheck={recheck} d={{...delivery,releaseId}} close={()=>{}}/>
  </MemoryRouter>));
  const text=()=>host.querySelector("textarea")!;
  const edit=(value:string)=>act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(text(),value);
    text().dispatchEvent(new Event("input",{bubbles:true}));
  });
  const preview=()=>act(async()=>{
    host.querySelector("form")!.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));
  });
  const submit=async(count:number)=>{
    await preview();
    expect(confirmation().textContent).toContain(text().value);
    expect(send).toHaveBeenCalledTimes(count-1);
    await decide("确认提交");
    await vi.waitFor(()=>expect(send).toHaveBeenCalledTimes(count));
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
    await preview();
    await decide("返回修改");
    expect(text().value).toBe("Draft");
    expect(send).not.toHaveBeenCalled();
    send.mockRejectedValue(new Error("Timeout")).mockRejectedValueOnce(new TypeError("Timeout"));
    await submit(1);
    expect(recheck).toHaveBeenCalledOnce();
    expect(text().value).toBe("Draft");
    expect(confirmation()).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("Timeout");
    await render("two");
    await render("one");
    await submit(2);
    expect(host.textContent).toContain("Timeout");
    expect(send.mock.calls[0][2]).toMatchObject({releaseId:"v1",artifact:{version:2,response:{kind:"answer",text:"Draft"}}});
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    await edit("Changed");
    await submit(3);
    expect(host.textContent).toContain("Timeout");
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
    await act(async()=>root.render(<MemoryRouter><AnswerTask owner="owner" d={delivery} close={()=>{}}/></MemoryRouter>));
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.querySelectorAll("a")).toHaveLength(3);
    expect(host.querySelectorAll("a")[1].textContent).toContain("第 2 次");
    const actions=Array.from(host.querySelectorAll("button")).filter(b=>b.textContent==="撤回提交");
    expect(actions).toHaveLength(2);
    await act(async()=>actions[1].click());
    expect(confirmation().textContent).toContain("第 2 次提交");
    expect(confirmation().textContent).toContain("下游作品");
    await decide("保留提交");
    expect(send).not.toHaveBeenCalled();
    await act(async()=>actions[1].click());
    await decide("确认撤回");
    expect(send).toHaveBeenCalledExactlyOnceWith("withdraw",{},{id:"previous",source:"panel"});
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
