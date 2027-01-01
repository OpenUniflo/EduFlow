// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { StudentCourse } from "@/features/course/classroom/StudentCourse";
// Warm both lazy entry modules before exercising the navigation transitions.
import "@/features/course/classroom/PracticePreview";
import "@/features/course/classroom/StudentWork";
import {
  independentPlatformPractice, PracticePreviewContext, withPrivatePlacements, type PracticePreviewSource, type PrivateAnswer,
} from "@/features/course/classroom/practicePreviewContext";
import { previewApplicationServices } from "./previewServices";

const mock=vi.hoisted(()=>({read:vi.fn(),write:vi.fn()}));
vi.mock("@/features/course/classroom/client",async original=>({
  ...await original<typeof import("@/features/course/classroom/client")>(),
  useClassData:mock.read, classRequest:mock.write,
}));

it("shows private practice only in its original placement without changing the issued task list", () => {
  const point={id:"repeated",title:"样本",materials:[],content:""};
  const issued={title:"示例",chapters:[{id:"chapter",title:"第一章",nodes:[
    {...point,tasks:[{id:"issued",title:"已发放"}]},{...point,tasks:[]},
  ]}]};
  const snapshot={...issued,chapters:[{...issued.chapters[0],nodes:[
    {...point,tasks:[{id:"closed",title:"未发放"}]},
    {...point,tasks:[{id:"private",title:"练习",required:true}]},
  ]}]};
  const view=withPrivatePlacements(issued,snapshot,new Set(["private"]));
  expect(view.chapters[0].nodes.map(n=>n.tasks.map(t=>t.id))).toEqual([["issued"],["private"]]);
  expect(view.chapters[0].nodes[1].tasks[0].required).toBe(false);
  expect(issued.chapters[0].nodes[1].tasks).toEqual([]);
  expect(withPrivatePlacements(issued,snapshot,new Set())).toBe(issued);
});

it("opens private practice only at an authorized sample placement and keeps delivery confirmation independent", async () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const task=previewApplicationServices.practiceTask;
  const session={role:"student" as const,userId:"student",name:"Sample",email:"sample@example.test",createdAt:"2026-01-01",capabilities:[]};
  const grant={courseId:task.courseId,classId:"sample-class",className:"示例班",courseTitle:task.courseTitle,
    id:"sample",revision:5,publishedAt:"2026-01-02"};
  const delivery={...grant,id:"issued",taskId:task.id,title:task.title,started:true,latest:null};
  const map={title:task.courseTitle,chapters:[{id:"chapter",title:"观察方法",
    nodes:["a","b"].map(id=>({id,title:"样本 "+id,materials:[],tasks:[{id:task.id,title:task.title}]}))}]};
  let issued=false, granted=true;
  const reload=vi.fn();
  mock.read.mockImplementation((action:string)=>({reload,data:
    action==="mine"?{access:granted?[grant]:[],deliveries:issued?[delivery]:[]}:
    action==="course-map"?{map,revision:5}:
    action==="delivery"?{...delivery,task,history:[],releaseId:"published",blocked:null}:undefined}));
  const answers=new Map<string,PrivateAnswer>();
  const source:PracticePreviewSource={entry:"/classwork/sample/course?point=a",requiresSubmission:vi.fn(),
    setRequiresSubmission:vi.fn(), publish:vi.fn(),
    independent(scope,id) {
      if(id!==task.id || scope.owner!==session.userId || scope.courseId!==task.courseId) return;
      const key=JSON.stringify([scope,id]);
      return {task,read:()=>answers.get(key),save:value=>answers.set(key,value)};
    }};
  const url=(point:string)=>"/classwork/sample/course?point="+point+"&item="+task.id;
  const router=createMemoryRouter([{path:"/classwork/:deliveryId/course",element:
    <PracticePreviewContext.Provider value={source}><StudentCourse session={session}/></PracticePreviewContext.Provider>}],
    {initialEntries:[url("a")]});
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const button = (label: string) => Array.from(document.querySelectorAll("button")).find(el => el.textContent === label);
  const click = (label:string)=>act(async()=>button(label)!.click());
  const input = () => host.querySelector("textarea")!;
  const fill = (value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const visit=(path:string)=>act(async()=>{await router.navigate(path);});
  try {
    await act(async()=>root.render(<RouterProvider router={router}/>));
    await act(async()=>vi.dynamicImportSettled());
    expect(host.textContent).toContain("观察方法 · 样本 a");
    expect(host.textContent).toContain("无需提交");
    expect(host.querySelector('[role=radiogroup]')).toBeNull();
    fill("practice only");
    await click("保存练习");
    await visit(url("unknown"));
    expect(input()).toBeNull();
    await visit(url("b"));
    expect(input().value).toBe("practice only");
    expect(host.textContent).toContain("观察方法 · 样本 b");
    expect(answers.size).toBe(1);
    const self=independentPlatformPractice(source,session.userId,task.courseId,"v5",task.id);
    expect(self?.read()).toBeUndefined();
    self!.save({note:"private note",link:""});
    expect(independentPlatformPractice(source,session.userId,task.courseId,"v5",task.id)?.read()?.note).toBe("private note");
    expect(independentPlatformPractice(source,session.userId,task.courseId,"v5",task.id,"submitted")).toBeUndefined();
    expect(independentPlatformPractice(undefined,session.userId,task.courseId,"v5",task.id)).toBeUndefined();
    expect(button("预览并提交")).toBeUndefined();
    granted=false;
    await visit(url("a"));
    expect(input()).toBeNull();
    expect(host.textContent).not.toContain(task.description);
    expect(mock.write).not.toHaveBeenCalled();
    granted=true;
    issued=true;
    await visit(url("b"));
    await act(async()=>vi.dynamicImportSettled());
    expect(input().value).toBe("");
    expect(button("预览并提交")?.disabled).toBe(true);
    fill("formal answer");
    await click("预览并提交");
    await click("返回修改");
    expect(input().value).toBe("formal answer");
    expect(mock.write).not.toHaveBeenCalled();
    mock.write.mockResolvedValue({id:"receipt"});
    await click("预览并提交");
    await click("确认提交");
    await act(async () => { await vi.waitFor(() => expect(mock.write).toHaveBeenCalledTimes(1)); });
    expect(mock.write.mock.calls[0][2]).toMatchObject({releaseId:"published",artifact:{response:{kind:"answer",text:"formal answer"}}});
    expect(request).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    router.dispose();
    vi.unstubAllGlobals();
  }
});
