import {isDeepStrictEqual} from "node:util";
import {z} from "zod";
import type {SupabaseClient} from "@supabase/supabase-js";
import {matchesSource,inputOperation,submissionReferences,type OutputReference} from "../../src/features/course/learningPoints/outputContract.js";
import {compatibleInput,workflowCopyId,type OutputVersion} from "../../src/features/course/learningPoints/outputSnapshot.js";
import {inputDigest} from "../../src/features/course/learningPoints/runBinding.js";
import type {PracticeTask} from "../../src/features/course/classroom/model.js";
import {ApiError} from "./http.js";
import {dataOrThrow} from "./query.js";

const receipt=z.strictObject({
  runId:z.uuid(),caseId:z.string().min(1).max(100),workflowId:z.string().min(1).max(160),
  revision:z.number().int().positive(),
  fields:z.record(z.string(),z.strictObject({snapshot:z.uuid(),digest:z.string().regex(/^[0-9a-f]{64}$/)})),
});
type Target={id:string;releaseId:string;task:PracticeTask};
type Use={kind:"text";value:string}|{kind:"copy";workflowId:string}
  |{kind:"run";binding:unknown;runId?:string;caseId?:string;workflowId?:string;revision?:number};
const changed="请核对上游成果、字段和版本，工作流更换输入后需重新运行。";
const invalid=()=>new ApiError(409,"practice_input_changed",changed);
export class UnavailableInputVersion extends ApiError {
  constructor(){super(409,"practice_input_changed",changed);}
}

// Each submitted case must use the same pinned inputs. Resolve the versions
// once after comparing the individual launch records, including earlier cases.
export function submittedBindings(raw:unknown,work:{workflowId:string;revision:number;
  caseResults?:readonly {caseId:string;runId:string;revision:number}[]}){
  const parsed=z.array(receipt).nonempty().max(12).safeParse(raw);
  const cases=work.caseResults;
  if(!parsed.success || !cases || parsed.data.length!==cases.length)throw invalid();
  const last=parsed.data[parsed.data.length-1];
  if(parsed.data.some((row,i)=>row.workflowId!==work.workflowId || row.revision!==work.revision ||
    row.revision!==cases[i].revision || row.runId!==cases[i].runId ||
    row.caseId!==cases[i].caseId || !isDeepStrictEqual(row.fields,last.fields)))throw invalid();
  return last;
}

export function requireInputs(links:readonly OutputReference[],inputs:Record<string,string>){
  const decision=inputOperation(links,inputs);
  if(decision.missing.length)throw new ApiError(409,"missing_required_output","请先选择必需的上游成果。");
  if(!decision.allowed)throw invalid();
}

// Re-read only the learner's referenced versions. The write RPC repeats
// ownership, release and revocation checks under lock before committing.
export async function checkOutputUse(db:SupabaseClient,actor:string,d:Target,inputs:Record<string,string>,use:Use){
  // Saving the editable definition does not consume case data.
  const links=submissionReferences(d.task.outputContract?.references??[],use.kind==="copy"?"definition":undefined);
  requireInputs(links,inputs);
  if(!Object.keys(inputs).length)return;
  const parsed=use.kind==="run"?receipt.safeParse(use.binding):undefined;
  const binding=parsed?.data;
  if(use.kind==="run" && (!binding || !d.task.cases.some(c=>c.id===binding.caseId) ||
    (use.runId!==undefined && use.runId!==binding.runId) || (use.caseId!==undefined && use.caseId!==binding.caseId) ||
    (use.workflowId!==undefined && use.workflowId!==binding.workflowId) || (use.revision!==undefined && use.revision!==binding.revision) ||
    Object.keys(binding.fields).length!==Object.keys(inputs).length ||
    Object.entries(inputs).some(([field,id])=>binding.fields[field]?.snapshot!==id)))throw invalid();
  const seen=new Map<string,OutputVersion>();
  for(const [key,id] of Object.entries(inputs)){
    const link=links.find(item=>item.input===key);
    if(!seen.has(id)){
      const result=await db.rpc("practice_outputs_for",{p_actor:actor,p_delivery:d.id,p_release:d.releaseId,p_snapshot:id});
      const rows=dataOrThrow(result.data as OutputVersion[]|null,result.error,"Verify output use");
      const row=rows?.find(item=>item.id===id);
      if(!row)throw new UnavailableInputVersion();
      seen.set(id,row);
    }
    const source=seen.get(id)!;
    const body=source.body;
    if(!body || !compatibleInput(d.task,key,body) || !link || !matchesSource(link,source,d.id))throw invalid();
    if(body.type==="workflow"){
      const workflowId=use.kind==="copy"?use.workflowId:binding?.workflowId;
      if(key!=="workflow" || workflowId!==workflowCopyId(d.id,id))throw invalid();
      continue;
    }
    if(use.kind==="text" && body.type==="text" && use.value.includes(String(body.value)))continue;
    if(!binding || binding.fields[key].digest!==await inputDigest(body.value))throw invalid();
  }
}
