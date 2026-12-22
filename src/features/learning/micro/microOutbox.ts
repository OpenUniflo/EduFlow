import {z} from "zod";
import {readAccountData,updateAccountData} from "@/shared/browser/accountStore";
import {apiRequest,ApiRequestError,ApiResponseError} from "@/shared/api/apiClient";
import type {MicroPathProgress} from "./microLearning";

const id=z.string().min(1).max(512);
const answer=z.union([
  z.string(),z.array(z.string()),z.array(z.number()),
  z.object({kind:z.literal("flow"),edgeIds:z.array(z.string()),executed:z.number()}),
  z.object({kind:z.literal("simulation"),parameter:z.number(),executed:z.number()}),
  z.object({kind:z.literal("transformation"),cells:z.array(z.number()),executed:z.number()}),
  z.object({kind:z.literal("h5p-result"),contentRef:id,eventId:id,contentRevision:z.number().int(),
    packageHash:id,completionPolicy:z.enum(["completed","passed"]),
    result:z.object({completed:z.boolean(),success:z.boolean().optional(),score:z.number().optional(),maxScore:z.number().optional()})})
]);
// Only formal, versioned Micro answers can be retried. Never persist action runs,
// tokens, assistant messages, route payloads, drafts or a configurable target URL.
const event=z.object({
  action:z.literal("complete-step"),expectedUserId:id,expectedRevision:z.number().int().positive(),
  pathId:id,unitId:id,stepId:id,contextCourseId:id.optional(),idempotencyKey:z.uuid(),
  decisionId:z.uuid().optional(),choiceId:z.uuid().optional(),visitId:z.uuid().optional(),
  hintSeen:z.boolean().optional(),clientDurationMs:z.number().int().min(0).max(86400000).optional(),
  submission:answer.optional(),actionRunId:z.never().optional()
});
type Attempt=z.infer<typeof event>;
type Reply={correct:boolean;completed:boolean;pathProgress?:MicroPathProgress;actionStepIds?:string[]};
type History=Pick<Attempt,"pathId"|"unitId"|"stepId"|"expectedRevision"|"idempotencyKey"> & {
  reason:"revision"|"access"|"invalid"; time:number; seen?:boolean
};
type Box={pending:Attempt[];history:History[]};
const key="micro-outbox-v1";
const empty=():Box=>({pending:[],history:[]});
export const microOutboxChanged="eduflow:micro-outbox";
export class MicroPendingError extends Error {
  constructor(readonly key:string) {super("已保存在本机，联网后将自动核验。同步前不计入学习进度。");}
}
type Outcome="success"|"retry"|"conflict";
const observers=new Map<string,(value:Outcome)=>void>();
export function onMicroResolution(key:string,listener:(value:Outcome)=>void) {
  observers.set(key,listener);
  return ()=>{observers.delete(key);};
}
const send=(body:unknown)=>apiRequest<Reply>("/api/micro",{method:"POST",body:JSON.stringify(body)});
function transient(error:unknown) {
  return error instanceof TypeError || error instanceof ApiResponseError ||
    error instanceof ApiRequestError && (error.status>=500 || [408,429].includes(error.status));
}
function edit(owner:string,change:(box:Box)=>void) {
  return updateAccountData<Box>(owner,key,stored=>{
    const box=stored??empty();
    change(box);
    return box;
  });
}
export async function sendVersionedMicro(body:unknown) {
  try { return await send(body); }
  catch(error) {
    if(!transient(error))throw error;
    const parsed=event.safeParse(body);
    if(!parsed.success || JSON.stringify(parsed.data).length>70000)throw error;
    const item=parsed.data;
    await edit(item.expectedUserId,box=>{
      if(!box.pending.some(p=>p.idempotencyKey===item.idempotencyKey))box.pending.push(item);
    });
    window.dispatchEvent(new Event(microOutboxChanged));
    throw new MicroPendingError(item.idempotencyKey);
  }
}

export async function microSyncStatus(owner:string) {
  const box=await readAccountData<Box>(owner,key)??empty();
  return {pending:box.pending.length,unseen:box.history.filter(h=>!h.seen).map(h=>h.reason)};
}
export async function acknowledgeMicroHistory(owner:string) {
  await edit(owner,box=>{ for(const h of box.history)h.seen=true; });
}

// Multiple tabs may send the same key. Server idempotency is authoritative.
// Resolve only the matching key in a transaction, preserving concurrent enqueues.
export async function replayMicro(owner:string,active:()=>boolean) {
  const snapshot=await readAccountData<Box>(owner,key);
  let accepted=0;
  for(const item of snapshot?.pending??[]){
    if(!active())break;
    const parsed=event.safeParse(item);
    let outcome:Outcome="conflict";
    let reason:History["reason"]|undefined;
    if(!parsed.success || parsed.data.expectedUserId!==owner)reason="invalid";
    else try{
      const result=await send(parsed.data);
      if(typeof result?.correct!=="boolean")break;
      outcome=result.correct?"success":"retry";
      accepted++;
    }catch(error){
      if(!active() || !(error instanceof ApiRequestError) || transient(error) || error.status===401 || error.code==="learning_owner_changed")break;
      reason=error.status===409?"revision":[403,404].includes(error.status)?"access":"invalid";
    }
    if(!active())break;
    await edit(owner,box=>{
      const index=box.pending.findIndex(p=>p.idempotencyKey===item.idempotencyKey);
      if(index<0)return;
      const [record]=box.pending.splice(index,1);
      if(reason){
        const {pathId,unitId,stepId,expectedRevision,idempotencyKey}=record;
        box.history.push({pathId,unitId,stepId,expectedRevision,idempotencyKey,reason,time:Date.now()});
      }
    });
    if(active())observers.get(item.idempotencyKey)?.(outcome);
  }
  return accepted;
}
