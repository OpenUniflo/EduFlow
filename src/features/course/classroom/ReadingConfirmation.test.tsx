// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ReadingConfirmation } from "./ReadingConfirmation";

const request = vi.hoisted(() => vi.fn());
vi.mock("./client", () => ({classRequest:request}));

it("drops late reading observations on blur or disconnect and resets on a new grant", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.spyOn(document,"hasFocus").mockReturnValue(true);
  const host=document.createElement("div");
  const root=createRoot(host);
  const render=(accessId:string,minimum=12)=>act(async()=>{
    root.render(<ReadingConfirmation key={accessId} accessId={accessId} pointId="point"
      minimum={minimum} locked={false} done={false}/>);
  });
  const advance=(ms:number)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms);});
  const fire=(name:string)=>act(async()=>{window.dispatchEvent(new Event(name));});
  const button=()=>host.querySelector("button")!;
  let finish!: (value:unknown)=>void;
  request.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}))
    .mockResolvedValueOnce({token:"after-focus",elapsed:0,required:12})
    .mockResolvedValueOnce({token:"after-reconnect",elapsed:10,required:12})
    .mockResolvedValueOnce({token:null,elapsed:12,required:12});
  try {
    await render("first");
    await advance(200);
    expect(request).toHaveBeenCalledTimes(1);
    await fire("blur");
    await act(async()=>finish({token:null,elapsed:12,required:12}));
    await advance(30000);
    expect(button().disabled).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    await fire("focus");
    await advance(200);
    await fire("offline");
    await advance(20000);
    expect(request).toHaveBeenCalledTimes(2);
    await fire("online");
    await advance(200);
    expect(request).toHaveBeenLastCalledWith("reading-tick",{},{accessId:"first",pointId:"point",token:undefined});
    expect(button().disabled).toBe(true);
    await advance(2000);
    expect(request).toHaveBeenLastCalledWith("reading-tick",{},{accessId:"first",pointId:"point",token:"after-reconnect"});
    expect(button().disabled).toBe(false);
    await render("revised");
    expect(button().disabled).toBe(true);
    expect(host.textContent).toContain("0 / 12");
    await render("untimed",0);
    await act(async()=>button().click());
    expect(request).toHaveBeenLastCalledWith("complete-reading",{},{accessId:"untimed",pointId:"point"});
    await advance(20000);
    expect(request).toHaveBeenCalledTimes(5);
  } finally {
    await act(async()=>root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
