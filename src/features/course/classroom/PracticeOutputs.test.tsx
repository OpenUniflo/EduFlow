import {webcrypto} from "node:crypto";
// @vitest-environment jsdom
import {act, type ComponentProps} from "react";
import {createRoot} from "react-dom/client";
import {MemoryRouter} from "react-router-dom";
import {expect,it,vi} from "vitest";
import {PracticeOutputs} from "./PracticeOutputs";
import type {OutputVersion} from "../learningPoints/outputSnapshot";

const {request,list}=vi.hoisted(()=>({request:vi.fn(),list:vi.fn()}));
vi.mock("./client",()=>({classRequest:request,useClassData:list}));
vi.mock("./WorkPreview",()=>({freezeWork:vi.fn()}));
const pendingOutputs=vi.hoisted(()=>vi.fn().mockReturnValue({items:[]}));
vi.mock("./usePendingOutputs",()=>({usePendingOutputs:pendingOutputs}));

function snapshot(version:number):OutputVersion {
  const time="2026-01-01T00:00:00Z";
  return {version,id:"saved-"+version,delivery_id:"origin",task_id:"source",output_id:"result",
    created_at:time,digest:"hash-"+version,body:{type:"workflow",generatedAt:time,
      value:{pack:{root:{definition:{revision:version,name:"Sample"}}}}}};
}

it.each([true,false])("offers only authorized source tasks in the original edition or round (platform %s)",async platform=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  const root=createRoot(host);
  const sources=[{id:"a",title:"First",deliveryId:"round-A"},{id:"b",title:"Second",deliveryId:"round-B"}];
  const props={owner:"owner",courseRevision:"v7",sources:platform?sources:undefined,
    d:{id:"current",started:false,releaseId:"release",platform:platform||undefined,outputSources:platform?undefined:sources.slice(1),
      task:{id:"t",courseId:"course",outputContract:{outputs:[],references:[
        {taskId:"a",input:"draft",required:true,outputId:"text",alternatives:[{taskId:"b",outputId:"other"}]},
        {taskId:"b",input:"other",required:false,outputId:"extra"}]}}}} as unknown as ComponentProps<typeof PracticeOutputs>;
  list.mockReturnValue({data:{outputs:[]}});
  request.mockReset();
  try {
    await act(async()=>root.render(<MemoryRouter><PracticeOutputs {...props}/></MemoryRouter>));
    expect([...host.querySelectorAll("a")].map(link=>link.getAttribute("href"))).toEqual(platform?
      ["/courses/course/assignments/a?edition=v7","/courses/course/assignments/b?edition=v7"]:
      ["/classwork/round-B/course?task=round-B"]);
    expect(request).not.toHaveBeenCalled();
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each([true,false])("compares, cancels and rechecks a pinned input before switching (platform %s)",async platform=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const current=snapshot(3),candidate=snapshot(4);
  const alternative={...snapshot(3),id:"other-3",delivery_id:"alt",task_id:"second"};
  const versions=[current,candidate,alternative];
  list.mockReturnValue({data:{outputs:versions.map(({body,...v})=>v)}});
  request.mockReset().mockResolvedValue({outputs:versions});
  const onSelect=vi.fn();
  const host=document.createElement("div");
  const root=createRoot(host);
  const props={owner:"student",d:{id:"task",releaseId:"edition",started:true,platform:platform||undefined,
    task:{outputContract:{outputs:[],references:[{taskId:"source",input:"draft",outputId:"result",required:true,
      alternatives:[{taskId:"second",outputId:"result"}]}]}}},
    linked:{selected:{draft:{version:current,body:current.body}}},onSelect} as unknown as ComponentProps<typeof PracticeOutputs>;
  const click=async(label:string)=>{
    const button=[...host.querySelectorAll("button")].find(b=>b.textContent===label);
    expect(button).toBeDefined();
    await act(async()=>button!.click());
  };
  try {
    await act(async()=>root.render(<PracticeOutputs {...props}/>));
    expect(request).not.toHaveBeenCalled();
    await click("对比 v3 与 v4");
    expect(host.textContent).toContain("修改 内容.pack.root.definition.revision");
    expect(host.textContent).toContain("当前引用 · source · result · v3");
    expect(host.textContent).toContain("准备选用 · source · result · v4");
    await click("保留 v3");
    expect(host.textContent).not.toContain("确认改用");
    expect(onSelect).not.toHaveBeenCalled();
    await click("对比 v3 与 v4");
    request.mockResolvedValueOnce({outputs:[]});
    await click("确认改用 v4");
    expect(host.textContent).toContain("已失效");
    expect(onSelect).not.toHaveBeenCalled();
    await click("对比 v3 与 v4");
    await click("确认改用 v4");
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("draft",expect.objectContaining({id:candidate.id}),candidate.body);
    expect(request).toHaveBeenLastCalledWith("outputs",{id:"task",releaseId:"edition",
      ...(platform?{platform:"1"}:{}),snapshot:candidate.id});
    await click("对比 v3 与 v3");
    expect(host.textContent).toContain("当前引用 · source · result · v3");
    expect(host.textContent).toContain("准备选用 · second · result · v3");
    await click("确认改用 v3");
    expect(onSelect).toHaveBeenLastCalledWith("draft",expect.objectContaining({id:"other-3"}),alternative.body);
    expect(current).toEqual(snapshot(3));
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each([2,1,0])("identifies the original case on retry with %i remaining local runs",async count=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const runId=crypto.randomUUID(),generatedAt="2026-01-01T00:00:00Z";
  const body={type:"text",runId,caseId:"b",value:"Selected value",generatedAt};
  const change=vi.fn();
  pendingOutputs.mockImplementation(()=>({items:[{body,outputId:"out",requestId:"original",sources:{}}],change}));
  list.mockReturnValue({data:{outputs:[]},reload:vi.fn()});
  request.mockReset().mockResolvedValue({id:"saved"});
  const host=document.createElement("div");
  const root=createRoot(host);
  const runs=[{runId:crypto.randomUUID(),caseId:"a",finishedAt:generatedAt},
    {runId,caseId:"b",finishedAt:generatedAt}].slice(0,count);
  const props={owner:"student",runs,d:{id:"task",releaseId:"edition",started:true,
    task:{mode:"workflow",cases:[{id:"a",name:"First case"},{id:"b",name:"Second case"}],
      outputSchema:{type:"object",properties:{answer:{type:"string"}}},
      outputContract:{outputs:[{id:"out",name:"Answer",type:"text",field:"answer"}],references:[]}}}
  } as unknown as ComponentProps<typeof PracticeOutputs>;
  const click=async(label:string)=>act(async()=>{
    [...host.querySelectorAll("button")].find(button=>button.textContent===label)!.click();
  });
  try {
    await act(async()=>root.render(<PracticeOutputs {...props}/>));
    expect(host.textContent).toContain("本机有待恢复的保存请求");
    await click("核对并重试");
    if(count) expect(host.querySelector("select")!.selectedOptions[0].textContent).toContain("Second case");
    expect(host.textContent).toContain("来源案例 · Second case");
    expect(host.textContent?.includes("本机练习记录已移除")).toBe(count<2);
    expect(host.querySelector("pre")!.textContent).toContain("Selected value");
    expect(request).not.toHaveBeenCalled();
    await click("确认保存到云端");
    expect(request).toHaveBeenCalledWith("save-output",expect.anything(),
      expect.objectContaining({requestId:"original",body,confirmed:true}));
  } finally {
    await act(async()=>root.unmount());
    pendingOutputs.mockImplementation(()=>({items:[]}));
    vi.unstubAllGlobals();
  }
});

it.each([true,false])("preserves v1 on an earlier run after choosing v2 (platform %s)",async platform=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const time="2026-01-01T00:00:00Z";
  vi.stubGlobal("crypto",webcrypto);
  const run={document:{definition:{workflowId:"work",revision:1}},runId:crypto.randomUUID(),caseId:"case",finishedAt:time,
    input:{left:"Initial"},outputInputs:{left:"v1"},output:{answer:"Result"}};
  const original={...snapshot(1),id:"v1",body:{type:"text",value:"Initial",generatedAt:time}};
  const current={...snapshot(2),id:"v2",body:{type:"text",value:"Replacement",generatedAt:time}};
  const props={owner:"student",runs:[run],d:{id:"task",releaseId:"edition",started:true,platform:platform||undefined,
    task:{mode:"workflow",cases:[{id:"case",name:"Case"}],
      outputSchema:{type:"object",properties:{answer:{type:"string"}}},
      outputContract:{outputs:[{id:"out",name:"Answer",type:"text",field:"answer"}],
        references:[{taskId:"source",outputId:"result",input:"left",required:true}]}}},
    linked:{inputs:{left:"v2"},selected:{left:{version:current,body:current.body}}}} as unknown as ComponentProps<typeof PracticeOutputs>;
  const host=document.createElement("div");
  const root=createRoot(host);
  const click=async(label:string)=>act(async()=>{
    [...host.querySelectorAll("button")].find(b=>b.textContent===label)!.click();
  });
  const change=vi.fn();
  pendingOutputs.mockReturnValue({items:[],change});
  list.mockReturnValue({data:{outputs:[]},reload:vi.fn()});
  request.mockReset().mockResolvedValueOnce({outputs:[]}).mockResolvedValueOnce({outputs:[original]}).mockResolvedValueOnce({});
  try {
    await act(async()=>root.render(<PracticeOutputs {...props}/>));
    expect(host.textContent).toContain("原输入");
    expect(host.textContent).toContain("保存结果会保留运行时的来源版本");
    expect(host.textContent).toContain("原引用 v2 已不在可用版本中");
    await click("预览并保存 · Answer");
    expect(host.textContent).toContain("无法核对");
    expect(host.textContent).not.toContain("确认保存到云端");
    await click("预览并保存 · Answer");
    expect(request).toHaveBeenLastCalledWith("outputs",{id:"task",releaseId:"edition",snapshot:"v1",...(platform?{platform:"1"}:{})});
    await vi.waitFor(async()=>{
      await act(async()=>{await new Promise(resolve=>setTimeout(resolve,1));});
      expect(host.textContent).toContain("left · v1");
    });
    await click("确认保存到云端");
    expect(change.mock.calls[0][1].sourceVersions).toEqual({left:1});
    expect(request.mock.calls[2][2].sources).toEqual({left:"v1"});
    expect(JSON.stringify(request.mock.calls[2][2])).not.toMatch(/Initial|Replacement|sourceVersions/);
  } finally {
    await act(async()=>root.unmount());
    pendingOutputs.mockReturnValue({items:[]});
    vi.unstubAllGlobals();
  }
});

it.each([true,false])("refreshes authorized outputs without exposing or uploading a local draft (platform %s)",async platform=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  const root=createRoot(host);
  const props={owner:"student",d:{id:"origin",releaseId:"edition",started:true,platform:platform||undefined,
    task:{mode:"workflow",outputContract:{outputs:[{id:"result",name:"Note",type:"text",field:"answer"}],references:[]}}}
  } as unknown as ComponentProps<typeof PracticeOutputs>;
  const click=async(label:string)=>act(async()=>{
    [...host.querySelectorAll("button")].find(b=>b.textContent?.startsWith(label))!.click();
  });
  pendingOutputs.mockReturnValue({items:[]});
  list.mockReset().mockReturnValue({data:{outputs:[]}});
  const saved={...snapshot(1),body:{type:"text",value:"Synced result",generatedAt:"2026-01-01T00:00:00Z"}};
  request.mockReset().mockResolvedValue({outputs:[saved]});
  try {
    await act(async()=>root.render(<PracticeOutputs {...props}/>));
    expect(host.textContent).toContain("原设备确认并保存到云端");
    expect(host.textContent).not.toContain("本机有待恢复");
    list.mockReturnValue({data:{outputs:[saved]}});
    await click("刷新成果版本");
    expect(list).toHaveBeenLastCalledWith("outputs",{id:"origin",releaseId:"edition",...(platform?{platform:"1"}:{})},1,true,"student");
    expect(request).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("原设备");
    await click("查看 v1");
    expect(host.textContent).toContain("Synced result");
    list.mockReturnValue({data:{outputs:[]}});
    await click("刷新成果版本");
    expect(host.textContent).not.toContain("Synced result");
    expect(host.textContent).not.toContain("查看 v1");
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});

it("only revokes the reviewed output version after a fresh confirmation",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  const reload=vi.fn();
  list.mockReturnValue({data:{outputs:[snapshot(2),snapshot(3)]},reload});
  pendingOutputs.mockReturnValue({items:[]});
  request.mockReset().mockResolvedValue({});
  const props={owner:"student",d:{id:"origin",releaseId:"edition",started:true,
    task:{id:"source",title:"Sample",mode:"workflow",cases:[],
      outputContract:{outputs:[{id:"result",name:"Report",type:"workflow"}],references:[]}}}
  } as unknown as ComponentProps<typeof PracticeOutputs>;
  try {
    await act(async()=>root.render(<PracticeOutputs {...props}/>));
    const trigger=[...host.querySelectorAll("button")].filter(button=>button.textContent==="撤销版本")[1];
    trigger.focus();
    await act(async()=>trigger.click());
    const dialog=()=>document.querySelector("dialog")!;
    expect(dialog().textContent).toContain("Report v3");
    await act(async()=>dialog().querySelector("button")!.click());
    expect(document.activeElement).toBe(trigger);
    expect(request).not.toHaveBeenCalled();
    await act(async()=>trigger.click());
    const confirm=[...dialog().querySelectorAll("button")].find(button=>button.textContent==="确认撤销")!;
    await act(async()=>{confirm.click();confirm.click();});
    expect(request).toHaveBeenCalledExactlyOnceWith("revoke-output",expect.objectContaining({id:"origin"}),
      {releaseId:"edition",snapshot:"saved-3"});
    expect(reload).toHaveBeenCalledOnce();
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("retains personal versions without selection, withdrawal or draft controls once submitted",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  const root=createRoot(host);
  const item=snapshot(1);
  list.mockReturnValue({data:{outputs:[item]}});
  request.mockReset();
  const props={owner:"student",d:{id:"origin",releaseId:"edition",started:true,latest:{id:"s",status:"submitted"},
    task:{id:"source",outputContract:{outputs:[{id:"result",name:"Sample",type:"workflow"}],
      references:[{taskId:"source",input:"demo",outputId:"result",required:true}]}}},
    linked:{selected:{demo:{version:item,body:item.body}}},onSelect:vi.fn()} as unknown as ComponentProps<typeof PracticeOutputs>;
  try{
    await act(async()=>root.render(<MemoryRouter><PracticeOutputs {...props}/></MemoryRouter>));
    expect(host.textContent).toContain("Sample");
    expect(host.textContent).not.toMatch(/选用此版|已选用|取消引用|撤销成果|预览并保存/);
    expect(request).not.toHaveBeenCalled();
  }finally{
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});

it("applies a slow snapshot to the live draft and discards callbacks removed during the read",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  const root=createRoot(host);
  const item=snapshot(2);
  list.mockReturnValue({data:{outputs:[item]}});
  const props={owner:"student",d:{id:"task",releaseId:"edition",started:true,
    task:{outputContract:{outputs:[],references:[{taskId:"source",input:"draft",outputId:"result",required:true}]}}}} as unknown as ComponentProps<typeof PracticeOutputs>;
  let finish:()=>void=()=>{};
  request.mockReset().mockImplementation(()=>new Promise(resolve=>{
    finish=()=>resolve({outputs:[item]});
  }));
  const render=(select?:typeof props.onSelect)=>act(async()=>root.render(<PracticeOutputs {...props} onSelect={select}/>));
  const choose=()=>act(async()=>Array.from(host.querySelectorAll("button")).find(button=>button.textContent==="选用此版")!.click());
  const first=vi.fn(),edited=vi.fn();
  try {
    await render(first);
    await choose();
    await render(edited);
    await act(async()=>finish());
    expect(first).not.toHaveBeenCalled();
    expect(edited).toHaveBeenCalledOnce();
    await choose();
    await render();
    await act(async()=>finish());
    expect(edited).toHaveBeenCalledOnce();
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});

it("pins a single source on demand, rejects stale content and never chooses between alternative tasks",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div");
  const root=createRoot(host);
  const onSelect=vi.fn();
  const body={type:"text" as const,value:"Sample",generatedAt:"2026-01-01T00:00:00Z"};
  const newest={...snapshot(2),body},older={...snapshot(1),body};
  const other={...snapshot(4),body,task_id:"another"};
  const props={owner:"student",onSelect,linked:{selected:{}},desk:{
    render:(_panel:unknown,_controls:unknown,_busy:unknown,prior:unknown)=>prior,
  },d:{id:"task",releaseId:"edition",started:true,task:{mode:"instruction",outputContract:{outputs:[],references:[
    {taskId:"source",outputId:"result",input:"answer",required:true,alternatives:[{taskId:"another",outputId:"result"}]},
  ]}}}} as unknown as ComponentProps<typeof PracticeOutputs>;
  const render=async(outputs:OutputVersion[])=>{
    list.mockReturnValue({data:{outputs},reload:vi.fn()});
    await act(async()=>root.render(<PracticeOutputs {...props}/>));
  };
  pendingOutputs.mockReturnValue({items:[]});
  request.mockReset().mockResolvedValueOnce({outputs:[{...newest,digest:"changed"}]}).mockResolvedValue({outputs:[newest]});
  try {
    await render([newest,older,other]);
    expect(host.textContent).not.toContain("使用第");
    await render([older,newest]);
    expect(host.textContent).toContain("使用第 2 版");
    expect(request).not.toHaveBeenCalled();
    await act(async()=>host.querySelector("button")!.click());
    expect(onSelect).not.toHaveBeenCalled();
    await act(async()=>{host.querySelector("button")!.click();host.querySelector("button")!.click();});
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("answer",newest,body);
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
