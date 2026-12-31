// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useActivationGuard } from "./useActivationGuard";

it.each([89, 189, 274])("rejects a second tap in a changed button slot after %d ms", async gap => {
  const write = vi.fn();
  function Action() {
    const [advanced, advance] = useState(false);
    const accept = useActivationGuard();
    return <button key={String(advanced)} onClick={event=>{
      if (accept(event)) {
        if (advanced) write();
        else advance(true);
      }
    }}>{advanced ? "标记已读" : "下一步"}</button>;
  }
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  function click(at: number) {
    const event = new MouseEvent("click", { bubbles:true, detail:1, clientX:245, clientY:230 });
    Object.defineProperty(event, "timeStamp", { value:at });
    act(()=>{host.querySelector("button")!.dispatchEvent(event);});
  }
  try {
    await act(async()=>root.render(<Action/>));
    click(100);
    expect(host.textContent).toBe("标记已读");
    click(100 + gap);
    expect(write).not.toHaveBeenCalled();
    click(1000);
    expect(write).toHaveBeenCalledOnce();
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
