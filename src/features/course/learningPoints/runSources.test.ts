import {expect,it,vi} from "vitest";
import {resolveRunSources} from "./runSources";
import type {OutputVersion} from "./outputSnapshot";

const link={taskId:"source",outputId:"field",input:"left",required:true};
const original:OutputVersion={id:"first",version:1,task_id:"source",output_id:"field",delivery_id:"delivery",
  digest:"original",created_at:"2026-01-01",body:{type:"json",value:{a:1,b:2},generatedAt:"2026-01-01"}};
const input={left:{b:2,a:1},right:{a:1,b:2}};

it("checks the same authorized source once for two inputs and compares JSON independent of key order",async()=>{
  const read=vi.fn().mockResolvedValue(original);
  const links=[link,{...link,input:"right"},{...link,input:"optional",required:false}];
  const outputInputs={left:"first",right:"first"};
  expect(await resolveRunSources({input,outputInputs},links,read)).toEqual({sources:outputInputs,versions:{left:1,right:1}});
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith("first");
});

it("rejects missing, revoked, mismatched and foreign inputs without falling back to current selections",async()=>{
  const run={input,outputInputs:{left:"first"}};
  for(const row of [undefined,{...original,id:"latest"},{...original,task_id:"other"},
    {...original,output_id:"other"},{...original,body:null}]) {
    await expect(resolveRunSources(run,[link],async()=>row)).rejects.toThrow(/来源版本/);
  }
  for(const stale of [{input},{...run,input:{left:"changed"}},{...run,outputInputs:{left:"first",unknown:"x"}}]) {
    await expect(resolveRunSources(stale,[link],async()=>original)).rejects.toThrow(/来源版本/);
  }
});
