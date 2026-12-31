// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {createMemoryRouter,RouterProvider} from "react-router-dom";
import {expect,it,vi} from "vitest";
import type {MockSession} from "@/features/auth/types";
import {StudentCourse} from "./StudentCourse";
import {TaskAccessCheck} from "./TaskRound";
import {ApiRequestError} from "@/shared/api/apiClient";
import {classRequest} from "./client";

const mocks=vi.hoisted(()=>({request:vi.fn()}));
vi.mock("@/shared/api/apiClient",async original=>({
  ...await original<typeof import("@/shared/api/apiClient")>(),apiRequest:mocks.request,
}));
vi.mock("./StudentWork",async ()=>{
  const {useState}=await import("react");
  const {classRequest,useClassData}=await import("./client");
  return {StudentTask:({deliveryId}:{deliveryId:string})=>{
    const [opened,open]=useState(false);
    useClassData("delivery",{id:deliveryId},0,true,"student");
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
    if(action==="delivery")return first;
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
    const firstCheck=finish;
    await act(async()=>{window.dispatchEvent(new Event("online"));});
    await act(async()=>finish({deliveries:[first,second]}));
    await act(async()=>firstCheck({deliveries:[]}));
    expect(button.closest("[inert]")).toBeNull();
    expect(host.querySelector("button")).toBe(button);
    const reject=async (cause:Error,id=first.id)=>{
      mocks.request.mockRejectedValueOnce(cause);
      await act(async()=>{ await expect(classRequest("submit",{id},{releaseId:"release"})).rejects.toBe(cause); });
    };
    await reject(new ApiRequestError("class_not_found","different delivery",404),second.id);
    await reject(new Error("offline"));
    const interrupted = new TypeError("Failed to fetch");
    mocks.request.mockRejectedValueOnce(interrupted);
    await act(async()=>{
      await expect(classRequest("submit",{id:first.id},{releaseId:"release"}))
        .rejects.toMatchObject({cause:interrupted,message:expect.stringMatching(/检查网络.*重试/)});
    });
    await reject(new ApiRequestError("output_not_found","missing output",404));
    expect(button.closest("[inert]")).toBeNull();
    const denyOutput=async(cause:Error,params:Record<string,string>)=>{
      mocks.request.mockRejectedValueOnce(cause);
      await act(async()=>{await expect(classRequest("outputs",{releaseId:"release",...params})).rejects.toBe(cause);});
    };
    const denied=new ApiRequestError("class_not_found","denied",404);
    await denyOutput(denied,{id:second.id,snapshot:"source"});
    await denyOutput(denied,{id:first.id,platform:"1"});
    await denyOutput(new ApiRequestError("output_not_found","missing output",404),{id:first.id,snapshot:"source"});
    await denyOutput(new TypeError("Failed to fetch"),{id:first.id});
    expect(button.closest("[inert]")).toBeNull();
    await denyOutput(denied,{id:first.id,snapshot:"source"});
    expect(button.closest("[inert]")).not.toBeNull();
    await act(async()=>finish({deliveries:[first,second]}));
    expect(button.closest("[inert]")).toBeNull();
    await denyOutput(new ApiRequestError("class_forbidden","denied",403),{id:first.id,bindings:"source"});
    expect(button.closest("[inert]")).not.toBeNull();
    await act(async()=>finish({deliveries:[first,second]}));
    expect(button.closest("[inert]")).toBeNull();
    await reject(new ApiRequestError("class_forbidden","denied",403));
    expect(button.closest("[inert]")).not.toBeNull();
    const outdated=finish;
    await reject(new ApiRequestError("class_not_found","denied",404));
    expect(finish).not.toBe(outdated);
    await act(async()=>finish({deliveries:[second]}));
    expect(host.textContent).toContain("此任务不属于当前班级课程");
    await act(async()=>outdated({deliveries:[first,second]}));
    expect(host.textContent).not.toContain("editing first");

    // Forward navigation may have only the authorized map, without a click label.
    await act(async()=>{await router.navigate("/classwork/second/course?point=point&task=second");});
    expect(host.querySelector(".cw-course-loading strong")?.textContent).toBe("Sample");
    expect(host.querySelector("button")?.textContent).toBe("返回课程");
    expect(host.textContent).not.toContain("open second");
    await act(async()=>finish({deliveries:[]}));
    expect(host.textContent).toContain("已不可访问");
    expect(host.textContent).not.toContain("Sample");
  }finally{
    await act(async()=>root.unmount());
    router.dispose();
    vi.unstubAllGlobals();
  }
});

it("keeps the focused local answer writable, but blocks submission until both checks finish",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  const post=vi.fn();
  const render=(course:boolean,task:boolean)=>act(async()=>root.render(
    <TaskAccessCheck checking={course}><TaskAccessCheck checking={task}>
      <form onSubmit={event=>{event.preventDefault();post();}}>
        <textarea data-local-answer defaultValue="Draft"/><button>Submit</button>
      </form>
    </TaskAccessCheck></TaskAccessCheck>));
  try {
    await render(false,false);
    const text=host.querySelector("textarea")!;
    const submit=host.querySelector("button")!;
    await act(async()=>{text.focus();text.setSelectionRange(3,3);});
    await render(true,true);
    expect(text.closest("[inert]")).toBeNull();
    expect(document.activeElement).toBe(text);
    expect(text.selectionStart).toBe(3);
    await act(async()=>submit.click());
    await render(false,true);
    await act(async()=>{submit.form!.dispatchEvent(new Event("submit",{cancelable:true,bubbles:true}));});
    expect(post).not.toHaveBeenCalled();
    await render(false,false);
    await act(async()=>submit.click());
    expect(post).toHaveBeenCalledOnce();
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
