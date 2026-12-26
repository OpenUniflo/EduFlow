import {stableJson} from "../classroom/assessment.js";
import {sameInput,type PracticeRun} from "../classroom/model.js";

export type RunBinding={
  runId:string;caseId:string;workflowId:string;revision:number;
  fields:Record<string,{snapshot:string;digest:string}>;
};

// A local execution is a learner declaration, never a grade. Only transfer
// the fingerprints of fields already selected from authorized versions.
export async function inputDigest(value:unknown){
  const bytes=new TextEncoder().encode(stableJson(value));
  const hash=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
}
export async function bindRun(run:PracticeRun,inputs:Record<string,string>):Promise<RunBinding|undefined>{
  if(!Object.keys(inputs).length)return;
  const {input,document:{definition}}=run;
  const fields=Object.fromEntries(await Promise.all(Object.entries(inputs).map(async ([name,snapshot])=>{
    if(run.outputInputs?.[name]!==snapshot)throw Error("请按本次输入重新运行。");
    const value=input && typeof input==="object"&&!Array.isArray(input)&&Object.prototype.hasOwnProperty.call(input,name)
      ?input[name]:undefined;
    return [name,{snapshot,digest:await inputDigest(value)}] as const;
  })));
  return {runId:run.runId,caseId:run.caseId,workflowId:definition.workflowId,revision:definition.revision,fields};
}

export function submissionRun(runs:readonly PracticeRun[],work:{workflowId:string;revision:number;caseResults?:readonly {caseId:string;runId:string}[]},inputs:Record<string,string>){
  if(!Object.keys(inputs).length)return;
  if(work.caseResults)return Promise.all(work.caseResults.map(async proof=>{
    const run=runs.find(row=>row.runId===proof.runId && row.caseId===proof.caseId &&
      row.document.definition.workflowId===work.workflowId && row.document.definition.revision===work.revision);
    const binding=run && await bindRun(run,inputs);
    if(!binding)throw Error("请使用当前作品和所选成果重新运行后提交。");
    return binding;
  }));
  const run=[...runs].reverse().find(row=>row.document.definition.workflowId===work.workflowId &&
    row.document.definition.revision===work.revision && sameInput(row.outputInputs,inputs));
  if(!run)throw Error("请使用当前作品和所选成果重新运行后提交。");
  return bindRun(run,inputs);
}
