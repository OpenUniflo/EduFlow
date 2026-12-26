// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {createMemoryRouter,RouterProvider} from "react-router-dom";
import {expect,it,vi} from "vitest";
import type {MockSession} from "@/features/auth/types";
import {StudentCourse} from "./StudentCourse";

const mocks=vi.hoisted(()=>({request:vi.fn()}));
vi.mock("@/shared/api/apiClient",async original=>({
  ...await original<typeof import("@/shared/api/apiClient")>(),apiRequest:mocks.request,
}));
vi.mock("./StudentWork",async ()=>{
  const {useState}=await import("react");
  const {classRequest}=await import("./client");
  return {StudentTask:({deliveryId}:{deliveryId:string})=>{
    const [opened,open]=useState(false);
    return <button onClick={async()=>{await classRequest("start",{id:deliveryId},{releaseId:"release"});open(true);}}>
      {opened?"editing":"open"} {deliveryId}
    </button>;
  }};
});
it("retains only the authorized editor across start, focus and reconnect, then clears a removed round",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const session:MockSession={userId:"student",role:"student",name:"Sample",email:"student@example.test",capabilities:[],createdAt:"2026-01-01"};
  const first={id:"first",taskId:"task",classId:"a",courseId:"course",revision:1,roundId:"round1",publishedAt:"2026-01-01",latest:null};
  const second={...first,id:"second",roundId:"round2",publishedAt:"2026-02-02"};
  const map={revision:1,map:{title:"Sample",chapters:[{id:"chapter",title:"Sample",nodes:[
    {id:"point",title:"Sample",materials:[],tasks:[{id:"task",title:"Practice"}]},
  ]}]}};
  const host=document.createElement("div"),root=createRoot(host);
  const router=createMemoryRouter([{path:"/classwork/:deliveryId/course",element:<StudentCourse session={session}/>}],
    {initialEntries:["/classwork/second/course?task=first"]});
  let finish:(rows:unknown)=>void=()=>{};
  let initial=true;
  mocks.request.mockImplementation(async(url:string)=>{
    const action=new URL(url,"https://example.test").searchParams.get("action");
    if(action==="course-map")return map;
    if(action==="start")return {started:true};
    if(action!=="mine")throw Error("unexpected request");
    if(initial){initial=false;return {deliveries:[first,second]};}
    return new Promise(resolve=>{finish=resolve;});
  });
  try{
    await act(async()=>root.render(<RouterProvider router={router}/>));
    const button=host.querySelector("button")!;
    expect(button.textContent).toContain("open first");
    await act(async()=>button.click());
    expect(button.closest("[inert]")).not.toBeNull();
    await act(async()=>finish({deliveries:[{...first,started:true},second]}));
    expect(host.querySelector("button")).toBe(button);
    expect(button.textContent).toContain("editing first");
    expect(button.closest("[inert]")).toBeNull();
    await act(async()=>{window.dispatchEvent(new Event("focus"));});
    const outdated=finish;
    await act(async()=>{window.dispatchEvent(new Event("online"));});
    await act(async()=>finish({deliveries:[second]}));
    expect(host.textContent).toContain("此任务不属于当前班级课程");
    await act(async()=>outdated({deliveries:[first,second]}));
    expect(host.textContent).not.toContain("editing first");
  }finally{
    await act(async()=>root.unmount());
    router.dispose();
    vi.unstubAllGlobals();
  }
});
