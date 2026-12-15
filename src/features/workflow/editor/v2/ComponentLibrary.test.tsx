// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { ComponentLibrary } from "./ComponentLibrary";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Added = [type: string, edgeId: string | undefined];
type InsertEdge = { id: string; label: string } | null;

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function mount(insertEdge: InsertEdge, added: Added[]) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => {
    root.render(<ComponentLibrary
      readOnly={false}
      insertEdge={insertEdge}
      onAdd={(type, selectedEdge) => added.push([type, selectedEdge])}
      onClose={() => undefined}
    />);
  });
  return host;
}

afterEach(() => {
  document.body.innerHTML = "";
});

it("adds a step directly as a standalone draft with no edge chooser", () => {
  const added: Added[] = [];
  const host = mount(null, added);

  expect(host.querySelector("h2")?.textContent).toBe("添加步骤");
  expect(host.textContent).not.toContain("把步骤加在哪里？");

  const model = [...host.querySelectorAll<HTMLButtonElement>(".wf-component-item")]
    .find(button => button.textContent?.includes("使用模型生成内容"));
  expect(model).toBeDefined();
  expect(model?.textContent).not.toContain("独立放置，添加后手动连线");

  act(() => model?.click());
  expect(added).toEqual([["core.llm", undefined]]);
});

it("keeps the explicit edge shortcut scoped to that one labelled edge", () => {
  const added: Added[] = [];
  const host = mount({ id: "edge-1", label: "开始 · 下一步 → 结束" }, added);

  expect(host.querySelector("h2")?.textContent).toBe("在连线上插入步骤");
  expect(host.textContent).toContain("开始 · 下一步 → 结束");
  expect(host.textContent).not.toContain("把步骤加在哪里？");

  const model = [...host.querySelectorAll<HTMLButtonElement>(".wf-component-item")]
    .find(button => button.textContent?.includes("使用模型生成内容"));
  expect(model?.textContent).not.toContain("独立放置，添加后手动连线");

  act(() => model?.click());
  expect(added).toEqual([["core.llm", "edge-1"]]);
});

it.each([
  ["结束", "core.end"],
  ["并行分支", "control.fork"],
  ["等待汇合", "control.join"],
  ["动态分发", "control.send"],
])("adds the non-splittable %s step standalone from an edge context", (label, type) => {
  const added: Added[] = [];
  const host = mount({ id: "edge-1", label: "开始 → 结束" }, added);
  setInputValue(host.querySelector<HTMLInputElement>('input[aria-label="搜索步骤"]')!, label);

  const match = [...host.querySelectorAll<HTMLButtonElement>(".wf-component-results .wf-component-item")]
    .find(button => button.textContent?.includes(label));
  expect(match).toBeDefined();
  expect(match?.textContent).toContain("独立放置，添加后手动连线");

  act(() => match?.click());
  expect(added).toEqual([[type, undefined]]);
});

it("finds Send by its English name and adds it directly", () => {
  const added: Added[] = [];
  const host = mount(null, added);
  const search = host.querySelector<HTMLInputElement>('input[aria-label="搜索步骤"]');
  expect(search).not.toBeNull();
  setInputValue(search!, "Send");

  const matches = [...host.querySelectorAll<HTMLButtonElement>(".wf-component-results .wf-component-item")];
  expect(matches).toHaveLength(1);
  expect(matches[0].textContent).toContain("动态分发");

  act(() => matches[0].click());
  expect(added).toEqual([["control.send", undefined]]);
});
