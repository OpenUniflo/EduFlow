// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import PracticePreview from "@/features/course/classroom/PracticePreview";
import { previewApplicationServices } from "./previewServices";

it("isolates practice scenarios and creates only a transient confirmed sample receipt", async () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const button = (label: string) => Array.from(document.querySelectorAll("button")).find(el => el.textContent === label);
  const click = (label: string) => act(() => { button(label)!.click(); });
  const input = () => host.querySelector("textarea")!;
  const fill = (value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    await act(async () => root.render(<MemoryRouter><PracticePreview task={previewApplicationServices.practiceTask} /></MemoryRouter>));
    fill("private note");
    expect(button("查看提交")).toBeUndefined();
    click("未开放");
    expect(input()).toBeNull();
    click("开放免交");
    expect(input().value).toBe("");
    fill("practice only");
    expect(button("查看提交")).toBeUndefined();
    click("开放必交");
    expect(button("查看提交")?.disabled).toBe(true);
    fill("answer");
    click("查看提交");
    click("返回修改");
    expect(input().value).toBe("answer");
    expect(host.textContent).toContain("待批阅 · 0 份");
    click("查看提交");
    click("确认模拟提交");
    expect(host.textContent).toContain("待批阅 · 1 份");
    click("自学");
    expect(input().value).toBe("private note");
    expect(host.textContent).not.toContain("模拟回执");
    expect(request).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
