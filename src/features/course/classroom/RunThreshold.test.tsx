// @vitest-environment jsdom
import {act,useState} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {RunThreshold} from "./RunThreshold";
import type {PracticeSettings} from "./model";
vi.mock("@/shared/atlasVisibility",()=>({coursePreviewEnabled:true}));

it("round-trips selected outputs and thresholds without serializing inactive fields",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const cases=["a","b"].map(id=>({id,name:id,input:{}}));
  const config:PracticeSettings={cases,submissionMode:"results",minimumRuns:2,
    outputSchema:{type:"object",properties:{items:{type:"number",title:"数量"}}},
    includeDefinition:true,resultFields:cases.map(c=>({caseId:c.id,type:"number",field:"items",required:true}))};
  let current:PracticeSettings=config;
  function Form(){
    const [value,change]=useState(config);
    current=value;
    return <RunThreshold settings={value} change={change}/>;
  }
  const host=document.createElement("div"),root=createRoot(host);
  const choose=async(label:string,value:string)=>{
    const select=host.querySelector<HTMLSelectElement>('[aria-label="'+label+'"]')!;
    select.value=value;
    await act(async()=>{select.dispatchEvent(new Event("change",{bubbles:true}))});
  };
  try{
    await act(async()=>root.render(<Form/>));
    await choose("提交内容","definition");
    expect(current.resultFields).toBeUndefined();
    expect(current.includeDefinition).toBeUndefined();
    await choose("提交内容","proofs");
    await choose("最低有效运行次数","1");
    expect(host.textContent).toContain("实际至少 2 次");
    await choose("提交内容","results");
    expect(current).toEqual(config);
  }finally{
    await act(async()=>root.unmount());
    vi.unstubAllGlobals();
  }
});
