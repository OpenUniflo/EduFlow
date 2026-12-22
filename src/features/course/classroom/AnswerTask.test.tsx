// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { PracticeDelivery } from "./model";
import { AnswerTask } from "./AnswerTask";

const {send} = vi.hoisted(()=>({send:vi.fn()}));
vi.mock("./client",()=>({classRequest:send,statusText:()=>"进行中"}));
vi.mock("./PublishPanel",()=>({TaskBrief:()=>null}));

it("isolates drafts and retries the exact answer with one request ID until the learner edits it",async()=>{
  const delivery:PracticeDelivery={
    id:"d",releaseId:"v1",revision:1,className:"Sample",started:true,blocked:null,history:[],latest:null,
    task:{mode:"instruction",id:"a",title:"Task",courseId:"course",courseTitle:"Sample",
      description:"",expectedOutput:"",acceptanceCriteria:[],requirements:[],workflowTemplateId:"",
      knowledge:[],materials:[],prerequisites:[],minimumRuns:0,cases:[]},
  };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("confirm",()=>true);
  const host=document.createElement("div");
  const root=createRoot(host);
  const render=(owner:string,releaseId="v1")=>act(async()=>root.render(<MemoryRouter>
    <AnswerTask key={owner+releaseId} owner={owner} d={{...delivery,releaseId}} close={()=>{}}/>
  </MemoryRouter>));
  const text=()=>host.querySelector("textarea")!;
  const edit=(value:string)=>act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(text(),value);
    text().dispatchEvent(new Event("input",{bubbles:true}));
  });
  const submit=()=>act(async()=>{
    host.querySelector("form")!.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));
  });
  try {
    await render("one");
    await edit("Draft");
    await render("two");
    expect(text().value).toBe("");
    await render("one","v2");
    expect(text().value).toBe("");
    await render("one");
    expect(text().value).toBe("Draft");
    expect(send).not.toHaveBeenCalled();
    send.mockRejectedValue(new Error("Timeout"));
    await submit();
    await submit();
    expect(send.mock.calls[0][2]).toMatchObject({releaseId:"v1",artifact:{version:2,response:{kind:"answer",text:"Draft"}}});
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    await edit("Changed");
    await submit();
    expect(send.mock.calls[2][2].requestId).not.toBe(send.mock.calls[0][2].requestId);
  } finally {
    await act(async()=>root.unmount());
    sessionStorage.clear();
    vi.unstubAllGlobals();
  }
});
