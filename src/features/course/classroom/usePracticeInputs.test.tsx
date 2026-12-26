// @vitest-environment jsdom
import {act} from "react";
import {ApiRequestError} from "@/shared/api/apiClient";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {usePracticeInputs,type OutputContext} from "./usePracticeInputs";

const {request}=vi.hoisted(()=>({request:vi.fn()}));
vi.mock("./client",()=>({classRequest:request}));
vi.mock("@/shared/browser/accountStore",()=>({
  readAccountData:async()=>({answer:"chosen"}),updateAccountData:async()=>{},
}));

it("pins both case inputs across a delayed same-release refresh and rejects revoked or switched inputs",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div"),root=createRoot(host);
  const row={id:"chosen",delivery_id:"origin",task_id:"source",output_id:"out",digest:"original",
    body:{type:"text" as const,value:"Selected value",generatedAt:"2026-01-01T00:00:00Z"}};
  const delivery={id:"task",releaseId:"edition",started:false,blocked:null,
    task:{courseId:"course",id:"consumer",workflowTemplateId:"work",
      inputSchema:{type:"object",properties:{answer:{type:"string"}}},
      outputContract:{outputs:[],references:[{taskId:"source",input:"answer",outputId:"out",required:true}]},
      cases:["first","second"].map(id=>({id,name:id,input:{id,answer:"Original prompt"}}))},
  } as unknown as OutputContext;
  let linked!:ReturnType<typeof usePracticeInputs<OutputContext>>;
  function Page({scope}:{scope:OutputContext}){
    linked=usePracticeInputs("student",scope);
    return <span>{JSON.stringify(linked.effective.task.cases)}</span>;
  }
  const render=(scope:OutputContext)=>act(async()=>root.render(<Page scope={scope}/>));
  request.mockResolvedValue({outputs:[row]});
  try{
    await render(delivery);
    const run=await linked.prepareRun("workflow",linked.effective.task.cases);
    expect(run.context).toMatchObject({courseId:"course",assignmentId:"consumer",deliveryId:"task",
      releaseId:"edition",workflowTemplateId:"work",outputInputs:{answer:"chosen"}});
    let finish!:(value:unknown)=>void;
    request.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    await render({...structuredClone(delivery),started:true});
    expect(host.textContent).not.toContain("Original prompt");
    expect(run.cases.map(c=>c.input)).toEqual(["first","second"].map(id=>({id,answer:"Selected value"})));
    expect(linked.matches(run)).toBe(true);
    await linked.verifyRun(run);
    await act(async()=>finish({outputs:[row]}));
    await linked.verifyRun(run);
    await expect(linked.prepareRun("workflow",delivery.task.cases)).rejects.toThrow("案例与引用版本不一致");
    request.mockRejectedValueOnce(new ApiRequestError("class_not_found","没有找到你可以访问的班级作业。",404));
    await act(async()=>{
      await expect(linked.verifyRun(run)).rejects.toThrow("所选成果已失效或无法访问，请重新选择。");
    });
    expect(linked.actions).toMatchObject({canStart:true,canRun:false,canSubmit:false});
    expect(linked.inputs).toEqual({});
    await act(async()=>linked.select("answer",{...row,version:1,created_at:row.body.generatedAt},row.body));
    expect(linked.actions).toMatchObject({canStart:true,canRun:true,canSubmit:true});
    request.mockResolvedValue({outputs:[]});
    await act(async()=>{
      await expect(linked.verifyRun(run)).rejects.toThrow("上游成果已失效");
    });
    expect(linked.inputs).toEqual({});
    await render({...structuredClone(delivery),started:true});
    expect(linked.matches(run)).toBe(false);
    request.mockResolvedValue({outputs:[row]});
    await render({...delivery,releaseId:"next"});
    expect(linked.matches(run)).toBe(false);
    await expect(linked.verifyRun(run)).rejects.toThrow("任务或引用版本已变更");
  }finally{
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
