// @vitest-environment jsdom
import {act, type ComponentProps} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {PracticeOutputs} from "./PracticeOutputs";
import type {OutputVersion} from "../learningPoints/outputSnapshot";

const {request,list}=vi.hoisted(()=>({request:vi.fn(),list:vi.fn()}));
vi.mock("./client",()=>({classRequest:request,useClassData:list}));
vi.mock("./WorkPreview",()=>({freezeWork:vi.fn()}));
vi.mock("./usePendingOutputs",()=>({usePendingOutputs:()=>({items:[]})}));

function snapshot(version:number):OutputVersion {
  const time="2026-01-01T00:00:00Z";
  return {version,id:"saved-"+version,delivery_id:"origin",task_id:"source",output_id:"result",
    created_at:time,digest:"hash-"+version,body:{type:"workflow",generatedAt:time,
      value:{pack:{root:{definition:{revision:version,name:"Sample"}}}}}};
}

it.each([true,false])("compares, cancels and rechecks a pinned input before switching (platform %s)",async platform=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const current=snapshot(3),candidate=snapshot(4);
  const versions=[current,candidate];
  list.mockReturnValue({data:{outputs:versions.map(({body,...v})=>v)}});
  request.mockReset().mockResolvedValue({outputs:versions});
  const onSelect=vi.fn();
  const host=document.createElement("div");
  const root=createRoot(host);
  const props={owner:"student",d:{id:"task",releaseId:"edition",started:true,platform:platform||undefined,
    task:{outputContract:{outputs:[],references:[{taskId:"source",input:"draft",outputId:"result",required:true}]}}},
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
    expect(host.textContent).toContain("当前引用 v3");
    expect(host.textContent).toContain("准备选用 v4");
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
    expect(current).toEqual(snapshot(3));
  } finally {
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
