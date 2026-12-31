// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { OutputLookup } from "./OutputLookup";
import type { ClassCourseMap } from "./courseMap";

const request=vi.hoisted(()=>vi.fn());
vi.mock("./client",()=>({classRequest:request}));

it("reads versions on demand and keeps task references separate from saved versions",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const container=document.createElement("div");
  document.body.append(container);
  const root=createRoot(container);
  const map={chapters:[{nodes:[
    {id:"first",title:"第一步",tasks:[{id:"a",title:"记录"}]},
    {id:"next",title:"第二步",tasks:[{id:"b",title:"总结"}]}
  ]}]} as unknown as ClassCourseMap;
  const inspect=vi.fn();
  const version={delivery_id:"d",task_id:"a",output_id:"note",version:2};
  request.mockReset().mockResolvedValueOnce({
    id:"d",releaseId:"r",
    task:{id:"a",outputContract:{outputs:[{id:"note",name:"观察笔记"},{id:"table",name:"汇总表"}]}}
  }).mockResolvedValueOnce({outputs:[version,{...version,delivery_id:"other",version:8}]});
  try {
    await act(async()=>root.render(<OutputLookup map={map} inspect={inspect}
      deliveries={new Map([["a",{deliveryId:"d"}]])}
      links={[{source:"first",target:"next",sourceTask:"a",targetTask:"b",basis:"text"}]}/>));
    expect(request).not.toHaveBeenCalled();
    await act(async()=>container.querySelector("button")!.click());
    expect(request.mock.calls.map(([action])=>action)).toEqual(["delivery","outputs"]);
    const rows=container.querySelectorAll("dialog > div > button");
    expect(rows[0].textContent).toContain("已保存 v2");
    expect(rows[0].textContent).not.toContain("v8");
    expect(rows[0].textContent).toContain("此任务的成果用于 总结");
    expect(rows[1].textContent).toContain("尚未产出");
    await act(async()=>(rows[0] as HTMLButtonElement).click());
    expect(inspect).toHaveBeenCalledWith("first");
    expect(container.querySelector("dialog")).toBeNull();
  } finally {
    await act(async()=>root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
