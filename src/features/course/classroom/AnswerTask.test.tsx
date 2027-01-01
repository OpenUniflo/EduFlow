// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { PracticeDelivery } from "./model";
import { AnswerFields } from "./AnswerFields";
import { AnswerTask } from "./AnswerTask";
import { TaskAccessCheck } from "./TaskRound";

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
    expect(Array.from(host.querySelectorAll(".cw-attempts .cw-attempt-status"),el=>el.getAttribute("data-status")))
      .toEqual(["accepted","needs_revision","withdrawn"]);
    expect(host.textContent).not.toContain("用作草稿");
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

it("counts the complete outgoing answer including the link prefix and newline, without truncation",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  const root=createRoot(host);
  const delivery={id:"d",releaseId:"r",started:true,history:[],latest:null,
    task:{id:"t",title:"Sample",mode:"instruction",courseId:"c"}} as unknown as PracticeDelivery;
  const fill=(field:HTMLTextAreaElement|HTMLInputElement,value:string)=>act(async()=>{
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value")!.set!.call(field,value);
    field.dispatchEvent(new Event("input",{bubbles:true}));
  });
  try {
    await act(async()=>root.render(<MemoryRouter><AnswerTask owner="owner" d={delivery} close={()=>{}}/></MemoryRouter>));
    const button=host.querySelector<HTMLButtonElement>("form .cw-primary")!;
    const text=host.querySelector("textarea")!;
    const link=host.querySelector("input")!;
    const url="https://example.org/"+"a".repeat(12);
    await fill(text,"甲".repeat(12000));
    expect(button.disabled).toBe(false);
    await fill(text,"甲".repeat(11965));
    await fill(link,url);
    expect(host.querySelector(".cw-answer-length")?.textContent).toContain("超出 1 字");
    expect(button.disabled).toBe(true);
    expect(text.value.length).toBe(11965);
    await fill(text,"甲".repeat(11964));
    expect(button.disabled).toBe(false);
    await act(async()=>{host.querySelector("form")!.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));});
    expect(confirmation().querySelector(".cw-answer-text")?.textContent).toBe(text.value+"\n链接："+url);
    expect(send).not.toHaveBeenCalled();
  } finally {
    await act(async()=>root.unmount());
    sessionStorage.clear();
    vi.unstubAllGlobals();
  }
});

it("moves focus only after both course and task access checks finish",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  const delivery={id:"d",releaseId:"r",started:false,history:[],latest:null,
    task:{id:"t",title:"Sample",mode:"instruction",courseId:"c"}} as unknown as PracticeDelivery;
  const show=(started:boolean,course:boolean,task:boolean)=>act(async()=>root.render(<MemoryRouter>
    <TaskAccessCheck checking={course}><TaskAccessCheck checking={task}>
      <AnswerTask owner="owner" d={{...delivery,started}} close={()=>{}}/>
    </TaskAccessCheck></TaskAccessCheck>
  </MemoryRouter>));
  send.mockResolvedValue({started:true});
  try {
    await show(false,false,false);
    await act(async()=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent==="开始作答")!.click());
    expect(send).toHaveBeenCalledOnce();
    await show(true,true,true);
    expect(host.querySelector(".cw-before-start button[aria-busy=true]:disabled")).toBeTruthy();
    expect(host.querySelector("textarea")).toBeNull();
    expect(document.activeElement).not.toBe(host.querySelector("textarea"));
    await show(true,true,false);
    expect(host.querySelector("textarea")).toBeNull();
    expect(document.activeElement).not.toBe(host.querySelector("textarea"));
    await show(true,false,false);
    const field=host.querySelector("textarea");
    expect(field).toBeTruthy();
    expect(document.activeElement).toBe(field);
    await show(true,true,true);
    expect(host.querySelector("textarea")).toBe(field);
    expect(document.activeElement).toBe(field);
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  }
});

it("closes the attachment menu on Escape and still invokes an action once when reopened",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  const pick=vi.fn();
  try {
    await act(async()=>root.render(<AnswerFields draft={{note:"Draft",link:""}} edit={vi.fn()}
      desk={{counter:null,workActions:<button onClick={pick}>选择作品</button>}}/>));
    const toggle=host.querySelector<HTMLButtonElement>('[aria-label="添加作品"]')!;
    const choice=()=>host.querySelector<HTMLButtonElement>('[role="group"] button:last-child')!;
    act(()=>toggle.click());
    choice().focus();
    act(()=>{choice().dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));});
    expect(document.activeElement).toBe(toggle);
    expect(toggle.ariaExpanded).toBe("false");
    expect(pick).not.toHaveBeenCalled();
    act(()=>toggle.click());
    act(()=>choice().click());
    expect(pick).toHaveBeenCalledTimes(1);
    expect(toggle.ariaExpanded).toBe("false");
    expect(host.querySelector("textarea")?.value).toBe("Draft");
  }finally{
    await act(async()=>root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("preserves text when adding and removing a link and keeps invalid links flagged until fixed", async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  const delivery={id:"links",releaseId:"r",started:true,history:[],latest:null,
    task:{id:"t",title:"Sample",mode:"instruction",courseId:"c"}} as unknown as PracticeDelivery;
  const fill=(field:HTMLTextAreaElement|HTMLInputElement,value:string)=>act(()=>{
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value")!.set!.call(field,value);
    field.dispatchEvent(new Event("input",{bubbles:true}));
  });
  try {
    await act(async()=>root.render(<MemoryRouter><AnswerTask owner="owner" d={delivery} close={()=>{}}/></MemoryRouter>));
    const text=host.querySelector("textarea")!;
    fill(text,"My draft");
    const toggle=host.querySelector<HTMLButtonElement>(".cw-desk-toolbar button")!;
    act(()=>toggle.click());
    const url=host.querySelector<HTMLInputElement>('input[type="url"]')!;
    fill(url,"broken");
    act(()=>{url.checkValidity();});
    fill(url,"broken again");
    expect(url.getAttribute("aria-invalid")).toBe("true");
    fill(url,"https://example.org/");
    expect(url.getAttribute("aria-invalid")).toBe("false");
    act(()=>host.querySelector<HTMLButtonElement>('[aria-label="移除作品链接"]')!.click());
    expect(document.activeElement).toBe(toggle);
    expect(url.value).toBe("");
    expect(host.querySelector("textarea")).toBe(text);
    expect(text.value).toBe("My draft");
    expect(send).not.toHaveBeenCalled();
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  }
});
