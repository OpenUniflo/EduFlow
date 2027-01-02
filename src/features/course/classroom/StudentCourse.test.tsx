// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, Route, RouterProvider, Routes, useSearchParams } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { CompletionRule } from "@/shared/learning/assignmentCompletion";
import type { MockSession } from "@/features/auth/types";
import { ClassCourseCanvas } from "./ClassCourseCanvas";
import { StudentCourse } from "./StudentCourse";
import { StudyRoad } from "../path/StudyRoad";
import { RelationSwitch, relationView, useRelationLayer } from "./courseSurface";

const { reload, mine } = vi.hoisted(() => ({
  reload: vi.fn(),
  mine: { deliveries: [
    { classId: "a", courseId: "c", id: "issued", taskId: "t", title: "检查输入", revision: 1,
      publishedAt: "2026-01-01", latest: { status: "submitted",created_at:"2026-01-02" },
      completion: { source:"legacy-class",criterion:"submitted" } as CompletionRule },
    { classId: "b", courseId: "c", id: "other", taskId: "hidden", title: "其他班", revision: 1,
      publishedAt: "2026-01-01", latest: null, completion:{source:"unknown"} as CompletionRule },
  ] },
}));
vi.mock("./client", () => ({
  useClassData: (action: string) => ({ reload, data: action === "mine" ? mine : {
    revision: 1, map: { title: "课堂练习", chapters: [{ id: "ch", title: "输入输出", nodes: [{
      id: "secret", title: "隐藏的知识", content: "隐藏的内容", materials: [],
      tasks: [{ id: "t", title: "检查输入" }, { id: "hidden", title: "其他班" }],
    }] }] },
  } }),
}));
vi.mock("./StudentWork", () => ({
  StudentTask: ({ deliveryId, close }: { deliveryId: string; close(): void }) =>
    <button onClick={close}>返回任务列表 {deliveryId}</button>,
}));

it("reverses the course layer in the input frame inside the app's nested routes",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const pathname="/classwork/issued/course", search="?view=course&point=b&chapter=ch&lesson=l&position=p";
  const state={returnTo:"/archive"};
  function Control(){
    const [params]=useSearchParams();
    const layer=useRelationLayer(params);
    const map={title:"Course",chapters:[{id:"ch",title:"Chapter",nodes:[
      {id:"b",title:"Point",content:"",materials:[],tasks:[{id:"t",title:"Report"}]},
    ]}]};
    const relations=relationView(map,new Map([["t","Report"]]),[],layer);
    return <>
      <RelationSwitch layer={layer} relations={relations}/>
      <output>{layer.params.toString()}</output>
    </>;
  }
  const router=createMemoryRouter([{path:"*",element:<Routes>
    <Route path="/classwork/:deliveryId/course" element={<Control/>}/>
  </Routes>}],{initialEntries:[{pathname,search,state,hash:"#intro"}]});
  const host=document.createElement("div"),root=createRoot(host);
  try{
    await act(async()=>root.render(<RouterProvider router={router}/>));
    const buttons=host.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    const outputs=search+"&connections=milestones";
    await act(async()=>{
      // Sample before React can flush a deferred navigation at the end of act.
      buttons[0].dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}));
      expect(router.state.location).toMatchObject({pathname,search:outputs,state,hash:"#intro"});
      expect(buttons[1].ariaChecked).toBe("true");
      buttons[1].dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft",bubbles:true}));
      expect(router.state.location).toMatchObject({pathname,search,state,hash:"#intro"});
      expect(buttons[0].ariaChecked).toBe("true");
    });
    await act(async()=>{await router.navigate(-1);});
    expect(router.state.location).toMatchObject({pathname,search:outputs,state,hash:"#intro"});
    expect(buttons[1].ariaChecked).toBe("true");
    await act(async()=>{await router.navigate({pathname,search:outputs+"&chain=t",hash:"#intro"},{state});});
    await act(async()=>{
      host.querySelector<HTMLButtonElement>(".cw-trace")!.click();
      // Closing a panel before the next frame must not restore the old filter.
      expect(host.querySelector("output")?.textContent).toBe(outputs.slice(1));
      expect(router.state.location).toMatchObject({pathname,search:outputs,state,hash:"#intro"});
    });
  }finally{
    await act(async()=>root.unmount());
    router.dispose();
    vi.unstubAllGlobals();
  }
});

it("keeps old knowledge links closed, refreshes reviews and only opens assigned tasks", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const session: MockSession = {
    userId: "student", role: "student", name: "Sample", email: "student@example.test",
    capabilities: [], createdAt: "2026-01-01",
  };
  const base = "/classwork/issued/course?view=route&node=secret&layer=knowledge";
  const router = createMemoryRouter([
    { path: "/classwork/:deliveryId/course", element: <StudentCourse session={session} /> },
  ], { initialEntries: [base] });
  const host = document.createElement("div");
  const root = createRoot(host);
  const original=mine.deliveries[0];
  vi.spyOn(Element.prototype,"clientWidth","get").mockReturnValue(720);
  vi.stubGlobal("matchMedia",()=>({matches:false,addEventListener() {},removeEventListener() {}}));
  try {
    await act(async () => root.render(<RouterProvider router={router} />));
    expect(host.textContent).toContain("已完成 1 / 1");
    expect(host.textContent).not.toMatch(/知识|隐藏的内容|其他班|学习证据|已学/);
    expect(host.querySelectorAll('[role="tab"],.ef-point-trail,.st-tree')).toHaveLength(0);
    expect(host.querySelector('[aria-label="已发任务"]')?.textContent).toContain("检查输入");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    await act(async () => { vi.advanceTimersByTime(30000); });
    expect(reload).toHaveBeenCalledTimes(1);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => { vi.advanceTimersByTime(30000); });
    expect(reload).toHaveBeenCalledTimes(1);
    await act(async () => { await router.navigate(base + "&item=t"); });
    expect(host.textContent).toContain("返回任务列表 issued");
    await act(async () => host.querySelector("button")!.click());
    expect(reload).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain("已完成 1 / 1");
    await act(async () => { await router.navigate(base + "&task=other"); });
    expect(host.textContent).toContain("此任务不属于当前班级课程");
    mine.deliveries[0]={...original,completion:{source:"unknown"}};
    await act(async () => { await router.navigate(base); });
    expect(host.textContent).toContain("已完成 0 / 1");
    expect(host.textContent).toContain("完成条件待核对");
  } finally {
    mine.deliveries[0]=original;
    await act(async () => root.unmount());
    router.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("returns from a material source to the exact task and preserves its course context",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const session:MockSession={userId:"student",role:"student",name:"Sample",email:"student@example.test",capabilities:[],createdAt:"2026-01-01"};
  const pathname="/classwork/issued/course";
  const search="?view=course&chapter=ch&point=secret&task=origin";
  const state={materialSource:"issued",returnTo:pathname+search,returnState:{returnTo:"/archive"}};
  const router=createMemoryRouter([{path:"/classwork/:deliveryId/course",element:<StudentCourse session={session}/>}],
    {initialEntries:[{pathname,search:"?task=issued",state}]});
  const host=document.createElement("div"),root=createRoot(host);
  mine.deliveries.push({...mine.deliveries[0],id:"origin",taskId:"hidden"});
  try {
    await act(async()=>root.render(<RouterProvider router={router}/>));
    expect(host.textContent).toContain("返回任务列表 issued");
    await act(async()=>host.querySelector("button")!.click());
    expect(router.state.location).toMatchObject({pathname,search,state:{returnTo:"/archive",materialsFor:"origin"}});
    expect(host.textContent).toContain("返回任务列表 origin");
  }finally{
    mine.deliveries.pop();
    await act(async()=>root.unmount());
    router.dispose();
    vi.unstubAllGlobals();
  }
});

it.each(["before", "during"])("keeps the original chapter and point when v2 arrives %s practice",async timing=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("ResizeObserver",class {observe(){} disconnect(){}});
  const origin="/classwork/issued/course?view=route&chapter=ch&point=secret&anchor=chapter%3Ach";
  const newer={...mine.deliveries[0],id:"second",revision:2,publishedAt:"2026-02-01"};
  const session:MockSession={userId:"student",role:"student",name:"Sample",email:"student@example.test",capabilities:[],createdAt:"2026-01-01"};
  const router=createMemoryRouter([{path:"/classwork/:deliveryId/course",element:<StudentCourse session={session}/>}],
    {initialEntries:[origin,origin+"&task=issued"]});
  const host=document.createElement("div"),root=createRoot(host);
  try{
    if(timing==="before")mine.deliveries.push(newer);
    await act(async()=>root.render(<RouterProvider router={router}/>));
    if(timing==="during"){
      mine.deliveries.push(newer);
      await act(async()=>{await router.navigate(origin+"&task=issued",{replace:true});});
    }
    expect(host.textContent).toContain("返回任务列表 issued");
    await act(async()=>host.querySelector("button")!.click());
    const address=()=>router.state.location.pathname+router.state.location.search;
    expect(address()).toBe(origin);
    await act(async()=>{await router.navigate(-1);});
    expect(address()).toBe(origin);
    await act(async()=>{await router.navigate("/classwork/second/course?task=second");});
    expect(host.textContent).toContain("此课程版本已不可访问");
    expect(host.textContent).not.toContain("返回任务列表");
  }finally{
    mine.deliveries=mine.deliveries.filter(d=>d.id!==newer.id);
    await act(async()=>root.unmount());
    router.dispose();
    vi.unstubAllGlobals();
  }
});

it("does not open a task when the next point replaces the button under a second tap",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("matchMedia",()=>({matches:false,addEventListener(){},removeEventListener(){}}));
  const points=["first","second"].map(id=>({
    id,nodeId:id,title:id,chapterId:"ch",chapterTitle:"Chapter",chapterNumber:1,
    stateLabel:"",summary:"",status:"ready" as const,
  }));
  const host=document.createElement("div");
  const root=createRoot(host);
  const open=vi.fn(), task=vi.fn();
  const render=(selected:string)=>root.render(<StudyRoad selected={selected} memory={{}}
    plan={{points,label:"继续学习",resume:vi.fn()}} open={open} close={vi.fn()}
    detail={<button className="cr-link" onClick={task}>实践</button>}/>);
  const tap=(selector:string)=>{
    const event=new MouseEvent("click",{bubbles:true,detail:1,clientX:322,clientY:572});
    // Chromium timestamps use the performance clock, jsdom uses epoch time.
    Object.defineProperty(event,"timeStamp",{value:performance.now()});
    host.querySelector(selector)!.dispatchEvent(event);
  };
  try{
    await act(async()=>render("first"));
    act(()=>{tap(".ef-study-forward");});
    expect(open).toHaveBeenCalledWith("second");
    await act(async()=>render("second"));
    act(()=>{tap(".cr-link");});
    expect(task).not.toHaveBeenCalled();
    act(()=>host.querySelector<HTMLButtonElement>(".cr-link")!.click());
    expect(task).toHaveBeenCalledOnce();
  }finally{
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});

it("keeps only learning points and reverses pending route tabs for a course grant",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("matchMedia",()=>({matches:true,addEventListener(){},removeEventListener(){}}));
  const map={title:"Course",chapters:[{id:"chapter",title:"Chapter",nodes:[
    {id:"point",title:"Point",content:"",materials:[],tasks:[{id:"task",title:"Task"}]},
  ]}]};
  const router=createMemoryRouter([{path:"/course",element:<ClassCourseCanvas
    map={map} courseId="course" studentView backTo="/" backLabel="我的" selected="" learned={new Set()}
    memory={{}} inspect={()=>{}} close={()=>{}}/>}],{initialEntries:["/course?view=route"]});
  const host=document.createElement("div");
  const root=createRoot(host);
  try{
    await act(async()=>root.render(<RouterProvider router={router}/>));
    expect(host.querySelectorAll(".ef-trail-open")).toHaveLength(1);
    expect(host.querySelector(".ef-point-trail")?.textContent).toContain("1 项实践");
    expect(host.querySelector(".ef-point-trail")?.textContent).not.toContain("Task");
    const tabs=host.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    await act(async()=>{
      // Reverse the pending tab before the router commits its transition.
      for(const [index,key,view] of [[0,"End","course"],[1,"Home","route"]] as const){
        tabs[index].dispatchEvent(new KeyboardEvent("keydown",{key,bubbles:true}));
        const active=tabs[1-index];
        expect(active.ariaSelected).toBe("true");
        expect(active.getAttribute("aria-controls")).toBe(host.querySelector('[role="tabpanel"]')?.id);
        expect(new URLSearchParams(router.state.location.search).get("view")).toBe(view);
      }
    });
  }finally{
    await act(async()=>root.unmount());
    router.dispose();
    vi.unstubAllGlobals();
  }
});

it("shares the road across editing and preview without borrowing draft activities or learner progress",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const move=vi.fn(), inspect=vi.fn();
  const edit={
    panel:"", saving:false, draftCount:0, nameValue:"", naming:null, draggedTask:"", options:null,
    changeName:vi.fn(),editName:vi.fn(),renameChapter:vi.fn(),addChapter:vi.fn(),reorderChapter:vi.fn(),
    addNode:vi.fn(),linkDraft:vi.fn(),addConnection:vi.fn(),move,resources:vi.fn(),drafts:vi.fn(),
  };
  const nodes=["one","two"].map(id=>({id,title:id,content:"",materials:[],tasks:[]}));
  const map={title:"Course",chapters:[{id:"ch",title:"First",nodes},{id:"empty",title:"Empty",nodes:[]}]};
  const paths=[{
    id:"exercise",title:"Draft",scope:"global" as const,mode:"learn" as const,required:false,status:"draft" as const,
    knowledgeId:"one",estimatedMinutes:1,units:[{id:"unit",pathId:"exercise",position:0,estimatedMinutes:1,
      title:"Unit",required:false,steps:["a","b"].map(id=>({id,title:id,kind:"check" as const,body:""}))}],
  }];
  const memory={};
  const canvas=(preview:boolean)=><ClassCourseCanvas courseId="course" map={map} selected="" memory={memory}
    backLabel="课程" backTo="/" close={vi.fn()} inspect={inspect} edit={preview ? undefined : edit}
    studentView={preview} exercises={{paths,issued:preview?[]:undefined}}/>;
  const router=createMemoryRouter([{path:"/edit",element:canvas(false)},{path:"/preview",element:canvas(true)}],
    {initialEntries:["/edit?view=route"]});
  const host=document.createElement("div");
  const root=createRoot(host);
  const click=(selector:string)=>act(()=>host.querySelector<HTMLButtonElement>(selector)!.click());
  try{
    await act(async()=>root.render(<RouterProvider router={router}/>));
    const trail=()=>host.querySelector(".ef-point-trail")!;
    expect(trail().querySelectorAll("h3")).toHaveLength(2);
    expect(trail().textContent).toContain("0 个学习点");
    expect(trail().textContent).toContain("2 题练习");
    expect(trail().querySelector(".ef-trail-resume, img, [draggable=true]")).toBeNull();
    click(".ct-sort");
    click('[aria-label="下移one"]');
    expect(move).toHaveBeenCalledWith("one","ch",undefined);
    expect(inspect).not.toHaveBeenCalled();
    click(".ct-sort");
    click("[data-point=two]");
    expect(inspect.mock.calls[0][0]).toBe("two");
    await act(async()=>{await router.navigate("/preview?view=route");});
    expect(trail().querySelectorAll("h3")).toHaveLength(1);
    expect(trail().textContent).not.toContain("题练习");
    expect(trail().querySelectorAll(".ef-trail-resume")).toHaveLength(1);
    expect(host.querySelector(".ct-sort")).toBeNull();
  }finally{
    await act(async()=>root.unmount());
    router.dispose();
    vi.unstubAllGlobals();
  }
});
