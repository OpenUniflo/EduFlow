// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PlatformPointBody } from "./PlatformPointBody";

vi.mock("../classroom/client",()=>({classRequest:vi.fn()}));

it("edits a copy before saving, preserves additions on cancel and retries a single identity", async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const save = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const reference = {title:"Original", revisionId:"v1", description:"Content", supplement:""};
  const value = () => host.querySelector("textarea")!;
  const edit = (text:string) => act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(value(),text);
    value().dispatchEvent(new Event("input",{bubbles:true}));
  });
  const click = (label:string) => act(async()=>{
    Array.from(host.querySelectorAll("button")).find(b=>b.textContent===label)!.click();
  });
  try {
    await act(async()=>root.render(<PlatformPointBody node="p" body="" reference={reference} disabled={false} save={save}/>));
    await edit("Extra");
    await click("创建副本并修改原文");
    expect(value().value).toBe("Content\n\nExtra");
    await edit("Changed");
    await click("取消");
    expect(value().value).toBe("Extra");
    expect(save).not.toHaveBeenCalled();
    await click("创建副本并修改原文");
    await edit("Edited");
    await click("确认创建副本并保存");
    expect(host.querySelector('[role="alert"]')).toBeTruthy();
    expect(value().value).toBe("Edited");
    await click("确认创建副本并保存");
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0]).toEqual(["Edited",expect.stringMatching(/^draft-knowledge-/)]);
    expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
    expect(reference.description).toBe("Content");
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
