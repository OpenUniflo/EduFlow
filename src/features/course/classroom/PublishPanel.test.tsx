// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {MemoryRouter} from "react-router-dom";
import {expect,it,vi} from "vitest";
import {PublishPanel} from "./PublishPanel";
import ClassesPage from "./ClassesPage";
import {namesakeLabels,taskChoiceLabel} from "./labels";
import {CourseReadinessPanel} from "../authoring/CourseReadinessPanel";

const {send,preview,api}=vi.hoisted(()=>({
  send:vi.fn(),api:vi.fn(),
  preview:{revision:2,digest:"first",issues:["optional:complete:a"],tasks:[],excluded:[],canPublishReading:true},
}));
const issued=[
  {id:"first",title:"First task",roundId:"old",roundNumber:2,mode:"workflow",description:"Frozen   result"},
  {id:"another",title:"First task",roundId:"same-number",roundNumber:2,mode:"instruction",description:"Written answer"},
  {id:"second",title:"Other task",roundId:"other",roundNumber:3},
];
const tags=namesakeLabels(issued,t=>t.id,t=>t.title);
const editions=[{courseId:"course",revision:3,title:"History",fullCourse:true,tasks:issued.map(t=>({
  id:t.id,roundId:t.roundId,roundNumber:t.roundNumber,title:taskChoiceLabel(t.title,tags.get(t),t),
}))}];
vi.mock("./client",()=>({classRequest:send,useClassData:(action:string)=>({data:
  action==="preview"?preview:action==="groups"?{groups:[]}:action==="reissue-options"?{editions}
    :{classes:[{id:"class",name:"Sample",students:[{id:"s",name:"Original",number:""}]}]}})}));
vi.mock("@/shared/api/apiClient",()=>({apiRequest:api}));
vi.mock("@/features/workflow/editor/v2/FileInput",()=>({FileList:()=>null}));

it("renders publication checks, blocks unreachable requirements and binds review to the exact digest",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  Object.assign(HTMLDialogElement.prototype,{showModal(this:HTMLDialogElement){this.open=true;},close(this:HTMLDialogElement){this.open=false;}});
  const host=document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  const render=()=>act(async()=>root.render(<MemoryRouter><PublishPanel close={()=>{}} courseId="course"/></MemoryRouter>));
  const confirm=()=>host.querySelector<HTMLButtonElement>("button.cw-primary")!;
  try{
    send.mockClear();
    await render();
    await act(async()=>host.querySelector<HTMLInputElement>(".cw-class-choice input")!.click());
    expect(host.textContent).toContain("前置学习点没有必学内容");
    expect(confirm().disabled).toBe(true);
    preview.issues=[];
    await render();
    const dialog=host.querySelector("dialog")!;
    dialog.scrollTop=420;
    await act(async()=>confirm().click());
    expect(dialog.scrollTop).toBe(0);
    preview.digest="changed";
    await render();
    expect(host.textContent).toContain("发布内容已有变化");
    expect(confirm().disabled).toBe(true);
    expect(send).not.toHaveBeenCalled();
    await act(async()=>host.querySelector<HTMLButtonElement>("footer button")!.click());
    expect(dialog.scrollTop).toBe(420);
    expect(host.querySelector<HTMLInputElement>(".cw-class-choice input")!.checked).toBe(true);
    expect(document.activeElement).toBe(confirm());
    await act(async()=>confirm().click());
    await act(async()=>confirm().click());
    expect(send).toHaveBeenCalledWith("publish",{},expect.objectContaining({digest:"changed",revision:2,taskIds:[]}));
    const review=vi.fn();
    api.mockResolvedValue({total:0,gaps:[],digest:"verified",releaseReviewed:true});
    await act(async()=>root.render(<CourseReadinessPanel courseId="course" onReview={review}/>));
    expect(review).toHaveBeenLastCalledWith("verified");
  }finally{
    await act(async()=>root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("deduplicates exact matches, preserves existing members and reissues only the reviewed round and recipient on retry",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  Object.assign(HTMLDialogElement.prototype,{showModal(this:HTMLDialogElement){this.open=true;},close(this:HTMLDialogElement){this.open=false;}});
  const host=document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  const click=async(label:string)=>act(async()=>{
    [...host.querySelectorAll("button")].find(b=>b.textContent===label)!.click();
  });
  const account={id:"added",name:"New learner",number:"123"};
  send.mockReset()
    .mockResolvedValueOnce({students:[{...account,match_index:1},{...account,match_index:2}]})
    .mockResolvedValueOnce({id:"class"})
    .mockRejectedValueOnce(new Error("网络异常"))
    .mockResolvedValueOnce({published:1});
  try{
    await act(async()=>root.render(<MemoryRouter><ClassesPage/></MemoryRouter>));
    await act(async()=>host.querySelector<HTMLButtonElement>("button.cw-class")!.click());
    const input=host.querySelector("textarea")!;
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(input,"one@example.test,123,123,missing");
      input.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await click("核对账号");
    expect(send).toHaveBeenCalledExactlyOnceWith("resolve",{},{keys:["one@example.test","123","missing"]});
    expect(host.querySelector('[role="status"]')?.textContent).toContain("匹配到 1 人");
    expect(host.querySelector('[role="status"]')?.textContent).toContain("missing");
    await click("添加");
    await click("保存班级");
    expect(send).toHaveBeenLastCalledWith("save-class",{},expect.objectContaining({
      students:["s","added"],previous:["s"],previousName:"Sample",keys:["one@example.test"],
    }));
    expect(host.querySelector("dialog")).toBeNull();
    await click("选择历史补发范围");
    expect([...host.querySelectorAll<HTMLInputElement>("fieldset input")].map(c=>c.checked)).toEqual([false,true]);
    await act(async()=>{
      const select=host.querySelector("select")!;
      select.value="0";
      select.dispatchEvent(new Event("change",{bubbles:true}));
    });
    const choices=host.querySelectorAll("fieldset")[1]!;
    const chosen="First task · 同名任务 2 · 工作流 · Frozen result · 第 2 轮";
    expect(choices.textContent).toContain(chosen);
    expect(choices.textContent).toContain("First task · 同名任务 1 · 文字或链接 · Written answer · 第 2 轮");
    await act(async()=>choices.querySelector("input")!.click());
    await click("核对补发信息");
    const confirmation=host.querySelector("dialog")!.textContent;
    expect(confirmation).toContain("New learner");
    expect(confirmation).toContain("History · v3");
    expect(confirmation).toContain(chosen);
    expect(confirmation).not.toMatch(/Original|Other task|Written answer/);
    expect(send).toHaveBeenCalledTimes(2);
    await click("确认补发");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("网络异常");
    await click("确认补发");
    expect(send).toHaveBeenLastCalledWith("reissue",{},{
      course:"course",classId:"class",mode:"reissue",revision:3,fullCourse:true,
      recipients:["added"],students:["s","added"],taskIds:["first"],
      expectedRounds:{first:"old"},requestId:expect.any(String),
    });
    expect(host.querySelector("dialog")!.textContent).toContain(chosen);
    const requests = send.mock.calls;
    expect(requests[requests.length - 1]).toEqual(requests[requests.length - 2]);
  }finally{await act(async()=>root.unmount());host.remove();send.mockClear();vi.unstubAllGlobals();}
});

it("A53 starts private, clears confirmation on a scope change and publishes the reviewed copy only",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  Object.assign(HTMLDialogElement.prototype,{showModal(this:HTMLDialogElement){this.open=true;},close(this:HTMLDialogElement){this.open=false;}});
  const host=document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  const publish=vi.fn().mockResolvedValue({revision:"new"});
  const toggle=async(value:string)=>act(async()=>{
    const select=host.querySelector("select")!;
    select.value=value;select.dispatchEvent(new Event("change",{bubbles:true}));
  });
  const confirm=()=>host.querySelector<HTMLButtonElement>("button.cw-primary")!;
  try{
    api.mockResolvedValue({total:0,gaps:[],digest:"first",releaseReviewed:true});
    await act(async()=>root.render(<MemoryRouter><PublishPanel close={()=>{}} courseId="course"
      catalog={{revision:3,publish,copies:[{id:"copy",body:"Text",title:"Sample"}]}}/></MemoryRouter>));
    expect(host.querySelector("select")?.value).toBe("class");
    await toggle("platform");
    expect(confirm().disabled).toBe(true);
    const agree=()=>act(async()=>host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await agree();
    expect(confirm().disabled).toBe(false);
    await toggle("class");
    api.mockResolvedValue({total:0,gaps:[],digest:"next",releaseReviewed:true});
    await toggle("platform");
    expect(confirm().disabled).toBe(true);
    expect(publish).not.toHaveBeenCalled();
    await agree();
    await act(async()=>confirm().click());
    expect(publish).toHaveBeenCalledExactlyOnceWith("next",true);
  }finally{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();}
});
