// @vitest-environment jsdom
import {act,useLayoutEffect} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {ApiRequestError} from "@/shared/api/apiClient";
import {AuthoringAccess,useAuthoringAccess} from "./AuthoringAccess";

const api=vi.hoisted(()=>vi.fn());
vi.mock("@/shared/api/apiClient",()=>({
  apiRequest:api,
  ApiRequestError:class extends Error{
    constructor(public code:string,message:string,public status:number){super(message);}
  },
}));

it("preserves local input while checking and discards a late permission result after transfer or account switch",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  Object.assign(HTMLDialogElement.prototype,{showModal(this:HTMLDialogElement){this.open=true;},close(this:HTMLDialogElement){this.open=false;}});
  const host=document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  const courseId="course",actor="teacher";
  const access={actor,courseId,courseRevision:"one",draftRevision:1,canEdit:true,canPublish:true};
  let current!:ReturnType<typeof useAuthoringAccess>;
  function Form(){
    const scope=useAuthoringAccess();
    useLayoutEffect(()=>{current=scope;},[scope]);
    return <input defaultValue="Original"/>;
  }
  const open=(user:string)=>act(async()=>root.render(<AuthoringAccess courseId={courseId} actor={user}><Form/></AuthoringAccess>));
  try{
    await open(actor);
    const previous=current;
    const input=host.querySelector("input")!;
    input.value="Work in progress";
    input.focus();
    input.setSelectionRange(4,4);
    let verified!:(value:typeof access)=>void;
    api.mockImplementationOnce(()=>new Promise(resolve=>{verified=resolve;}));
    await act(async()=>{window.dispatchEvent(new Event("focus"));});
    expect(host.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(4);
    const blockedWrite = vi.fn();
    await expect(current.save(blockedWrite)).rejects.toThrow();
    expect(blockedWrite).not.toHaveBeenCalled();
    await act(async()=>verified(access));
    const write=vi.fn();
    api.mockRejectedValueOnce(new TypeError("network"));
    await act(async()=>{window.dispatchEvent(new Event("focus"));});
    expect(host.textContent).toContain("暂时无法核对");
    await expect(current.save(write)).rejects.toThrow();
    api.mockResolvedValueOnce(access);
    await act(async()=>{await current.check();});
    expect(host.querySelector("dialog")).toBeNull();
    expect(host.querySelector("input")?.value).toBe("Work in progress");
    // A successful first class send fires a same-window notification; the
    // channel copy can arrive after the next send starts waiting for access.
    const second=vi.fn(async()=>"delivered");
    let previousCheck!:(value:unknown)=>void,newest!:(value:unknown)=>void;
    api.mockImplementationOnce(()=>new Promise(resolve=>{previousCheck=resolve;}))
      .mockImplementationOnce(()=>new Promise(resolve=>{newest=resolve;}));
    const before=api.mock.calls.length;
    await act(async()=>{
      await current.run(async()=>window.dispatchEvent(new Event("classwork-change")),"publish");
      const send=current.run(second,"publish");
      expect(api).toHaveBeenCalledTimes(before+1);
      const latest=current.check();
      previousCheck({...access,canPublish:false});
      await Promise.resolve();
      expect(second).not.toHaveBeenCalled();
      newest(access);
      await latest;
      await expect(send).resolves.toBe("delivered");
    });
    expect(second).toHaveBeenCalledTimes(1);
    for(const changed of [{...access,canPublish:false},{...access,draftRevision:2}]){
      api.mockResolvedValueOnce(changed);
      await act(async()=>{
        window.dispatchEvent(new Event("classwork-change"));
        await expect(current.run(second,"publish")).rejects.toThrow();
      });
      expect(second).toHaveBeenCalledTimes(1);
      api.mockResolvedValueOnce(access);
      await act(async()=>{await current.check();});
    }
    let finish!:(access:unknown)=>void;
    api.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    let late!:Promise<void>;
    await act(async()=>{late=current.check();});
    api.mockRejectedValueOnce(new ApiRequestError("course_not_found","No longer available",404));
    await act(async()=>{await current.check();});
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelector("a")?.getAttribute("href")).toBe("/teaching");
    await act(async()=>{finish(access);await late;});
    expect(host.querySelector("input")).toBeNull();
    await open("successor");
    expect(host.querySelector("input")?.value).toBe("Original");
    await expect(previous.save(write)).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
    const specific=new ApiRequestError("reference_owner","Source unavailable",403);
    api.mockResolvedValueOnce({...access,actor:"successor"});
    await act(async()=>{await expect(current.run(()=>Promise.reject(specific),"write")).rejects.toBe(specific);});
    expect(host.querySelector("input")).not.toBeNull();
    const denied=new ApiRequestError("authoring_forbidden","Role changed",403);
    await act(async()=>{await expect(current.save(()=>Promise.reject(denied))).rejects.toBe(denied);});
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelector("a")?.getAttribute("href")).toBe("/");
  }finally{
    await act(async()=>root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
