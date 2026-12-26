import {expect,it,vi} from "vitest";
import type {SupabaseClient} from "@supabase/supabase-js";
import type {PracticeRun,PracticeTask} from "../../src/features/course/classroom/model";
import {submissionRun} from "../../src/features/course/learningPoints/runBinding";
import {inputOperation} from "../../src/features/course/learningPoints/outputContract";
import {checkOutputUse,submittedBindings} from "./outputOperation";

const link={input:"data",taskId:"producer",outputId:"x",required:true};
const task={id:"consumer",mode:"workflow",cases:[{id:"b"}],
  inputSchema:{properties:{data:{type:"object"}}},
  outputContract:{references:[link],outputs:[]}} as unknown as PracticeTask;
const target={id:"d",releaseId:"r",task};
const work={workflowId:"work",revision:2};
const inputs={data:crypto.randomUUID()};
const row={id:inputs.data,task_id:link.taskId,output_id:"x",body:{type:"json",value:{n:3}}};
const run={input:{data:{n:3},private:"unrelated"},runId:crypto.randomUUID(),caseId:"b",
  document:{definition:work},outputInputs:inputs} as unknown as PracticeRun;

it("A73 checks the actual run, fixed source, field type and current right separately from publish",async()=>{
  const binding=await submissionRun([run],work,inputs);
  expect(JSON.stringify(binding)).not.toContain("unrelated");
  expect(()=>submissionRun([run],{...work,revision:3},inputs)).toThrow();
  expect(()=>submissionRun([run],work,{data:crypto.randomUUID()})).toThrow();
  const rpc=vi.fn().mockResolvedValue({data:[row]});
  const db={rpc} as unknown as SupabaseClient;
  const use={kind:"run" as const,binding,...work};
  await checkOutputUse(db,"actor",target,inputs,use);
  expect(rpc).toHaveBeenCalledWith("practice_outputs_for",{p_actor:"actor",p_delivery:"d",p_release:"r",p_snapshot:inputs.data});
  for(const data of [[],[{...row,task_id:"foreign"}],[{...row,output_id:"another"}],
    [{...row,body:{type:"text",value:"3"}}],[{...row,body:{type:"json",value:{n:4}}}]]){
    rpc.mockResolvedValueOnce({data});
    await expect(checkOutputUse(db,"actor",target,inputs,use)).rejects.toMatchObject({code:"practice_input_changed"});
  }
});
it("A36 absent optional outputs allow independent work, supplied unknown fields fail closed",async()=>{
  const db={} as SupabaseClient;
  const use={kind:"run" as const,binding:undefined};
  const links=[{...link,required:false}];
  const alternative={...target,task:{...task,outputContract:{outputs:[],references:links}}};
  expect(inputOperation(links,{}).allowed).toBe(true);
  await checkOutputUse(db,"actor",alternative,{},use);
  expect(inputOperation([link],{}).allowed).toBe(false);
  await expect(checkOutputUse(db,"actor",target,{},use)).rejects.toMatchObject({code:"missing_required_output"});
  await expect(checkOutputUse(db,"actor",alternative,{other:"x"},use)).rejects.toMatchObject({code:"practice_input_changed"});
});

it("checks the first proof binding even when the final case matches",async()=>{
  const earlier={...run,caseId:"a",runId:crypto.randomUUID()};
  const submitted={...work,caseResults:[earlier,run].map(({caseId,runId})=>({caseId,runId,revision:work.revision}))};
  const bindings=await submissionRun([earlier,run],submitted,inputs);
  if(!Array.isArray(bindings))throw Error("missing per-case bindings");
  expect(submittedBindings(bindings,submitted)).toEqual(bindings[1]);
  const changed=await submissionRun([{...earlier,input:{data:{n:4}}},run],submitted,inputs);
  expect(()=>submittedBindings(changed,submitted)).toThrow();
  expect(()=>submittedBindings([{...bindings[0],revision:1},bindings[1]],submitted)).toThrow();
});
