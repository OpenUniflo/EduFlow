// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {MemoryRouter} from "react-router-dom";
import {expect,it,vi} from "vitest";
import {PublishPanel} from "./PublishPanel";
import {CourseReadinessPanel} from "../authoring/CourseReadinessPanel";

const {send,preview,api}=vi.hoisted(()=>({
  send:vi.fn(),api:vi.fn(),
  preview:{revision:2,digest:"first",issues:["optional:complete:a"],tasks:[],excluded:[],canPublishReading:true},
}));
vi.mock("./client",()=>({classRequest:send,useClassData:(action:string)=>({data:
  action==="preview"?preview:action==="groups"?{groups:[]}:{classes:[{id:"class",name:"Sample",students:[{id:"s"}]}]}})}));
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
    await render();
    await act(async()=>host.querySelector<HTMLInputElement>(".cw-class-choice input")!.click());
    expect(host.textContent).toContain("前置学习点没有必学内容");
    expect(confirm().disabled).toBe(true);
    preview.issues=[];
    await render();
    host.querySelector("dialog")!.scrollTop = 725;
    await act(async()=>confirm().click());
    expect(host.querySelector("dialog")!.scrollTop).toBe(0);
    preview.digest="changed";
    await render();
    expect(host.textContent).toContain("发布内容已有变化");
    expect(confirm().disabled).toBe(true);
    expect(send).not.toHaveBeenCalled();
    await act(async()=>host.querySelector<HTMLButtonElement>("footer button")!.click());
    expect(host.querySelector("dialog")!.scrollTop).toBe(725);
    expect(host.querySelector<HTMLInputElement>(".cw-class-choice input")!.checked).toBe(true);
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
