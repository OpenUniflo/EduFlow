import {retryScope, waitForRelease} from "@/shared/api/releaseClient";
import {z} from "zod";
import {readAccountData,updateAccountData} from "@/shared/browser/accountStore";
import {apiRequest} from "@/shared/api/apiClient";
import {definitiveMicroRejection,transientMicroFailure} from "./microDelivery";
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
  pathId:id,unitId:id,stepId:id,contextCourseId:id.optional(),classAccessId:id.optional(),idempotencyKey:z.uuid(),
  decisionId:z.uuid().optional(),choiceId:z.uuid().optional(),visitId:z.uuid().optional(),
  hintSeen:z.boolean().optional(),clientDurationMs:z.number().int().min(0).max(86400000).optional(),
  submission:answer.optional(),actionRunId:z.never().optional()
});
type Attempt=z.infer<typeof event>;
type Reply={correct:boolean;completed:boolean;pathProgress?:MicroPathProgress;actionStepIds?:string[]};
type History=Pick<Attempt,"pathId"|"unitId"|"stepId"|"expectedRevision"|"idempotencyKey"> & {
  reason:"revision"|"access"|"invalid"; time:number; seen?:boolean
};
type Resolution={id:string;outcome:Outcome};
type Box={pending:Attempt[];history:History[];recent?:Resolution[];unverifiedSeen?:boolean};
const unscoped="micro-outbox-v1";
function key() {
  const scope=retryScope();
  return scope ? unscoped+":"+scope : unscoped;
}
// Older entries prove the account ID only. The origin can be reused for
// another project. Do not adopt them into this queue, even on an ID match.
async function unverifiedPending(owner:string) {
  if(!retryScope())return false;
  try {
    if(Object.keys(localStorage).some(k=>k.startsWith("eduflow:step-observation:"+owner+":")))return true;
  } catch { /* An unavailable observation store need not block the answer queue. */ }
  const old=await readAccountData<Box>(owner,unscoped);
  return old?.pending?.some(item=>item.expectedUserId===owner)??false;
}
const empty=():Box=>({pending:[],history:[]});
export const microOutboxChanged="eduflow:micro-outbox";
export class MicroPendingError extends Error {
  constructor(readonly key:string) {super("已保存在本机，联网后将自动核验。同步前不计入学习进度。");}
}
type Outcome="success"|"retry"|"conflict";
// A tab can drain the queue before the submitting tab mounts its listener.
// Only a wake-up crosses tabs. Never broadcast the answer or trust messages as progress.
function resolutionChannel(owner:string) {
  try { return new window.BroadcastChannel("eduflow:micro-sync:"+owner+":"+key()); }
  catch { return undefined; } // Focus and online checks still work.
}
export function observeMicroSync(owner:string,inspect:()=>void) {
  const channel=resolutionChannel(owner);
  if(channel)channel.onmessage=inspect;
  return ()=>channel?.close();
}
export function onMicroResolution(id:string,listener:(value:Outcome)=>void,owner:string) {
  let active=true;
  const inspect=()=>{
    void readAccountData<Box>(owner,key()).then(box=>{
      if(!active)return;
      const result=box?.recent?.find(row=>row.id===id);
      if(result || (box && !box.pending.some(item=>item.idempotencyKey===id))){
        active=false;
        // A long-suspended tab may have missed the bounded receipt window.
        listener(result?.outcome ?? "conflict");
      }
    }).catch(()=>{ /* The sync notice handles storage failures. */ });
  };
  const stop=observeMicroSync(owner,inspect);
  window.addEventListener(microOutboxChanged,inspect);
  window.addEventListener("focus",inspect);
  window.addEventListener("online",inspect);
  inspect();
  return ()=>{
    active=false;
    stop();
    window.removeEventListener(microOutboxChanged,inspect);
    window.removeEventListener("focus",inspect);
    window.removeEventListener("online",inspect);
  };
}
const send=(body:unknown)=>apiRequest<Reply>("/api/micro",{method:"POST",body:JSON.stringify(body)});
function edit(owner:string,change:(box:Box)=>void) {
  return updateAccountData<Box>(owner,key(),stored=>{
    const box=stored??empty();
    change(box);
    return box;
  });
}
// Match the learning attempt, ignoring elapsed time and other telemetry.
// The original queued payload and key stay paired even after a reload.
function sameAttempt(a:Attempt,b:Attempt) {
  return a.expectedUserId===b.expectedUserId && a.pathId===b.pathId &&
    a.expectedRevision===b.expectedRevision && a.unitId===b.unitId && a.stepId===b.stepId &&
    a.contextCourseId===b.contextCourseId && a.classAccessId===b.classAccessId && a.decisionId===b.decisionId &&
    a.choiceId===b.choiceId && a.visitId===b.visitId &&
    JSON.stringify(a.submission)===JSON.stringify(b.submission);
}
export async function sendVersionedMicro(body:unknown) {
  const parsed=event.safeParse(body);
  if(parsed.success){
    const item=parsed.data;
    const box=await readAccountData<Box>(item.expectedUserId,key()).catch(()=>undefined);
    const pending=box?.pending.find(other=>sameAttempt(other,item));
    if(pending)throw new MicroPendingError(pending.idempotencyKey);
  }
  try { return await send(body); }
  catch(error) {
    if(!transientMicroFailure(error))throw error;
    if(!parsed.success || JSON.stringify(parsed.data).length>70000)throw error;
    const item=parsed.data;
    let queued=item.idempotencyKey;
    await edit(item.expectedUserId,box=>{
      const existing=box.pending.find(p=>p.idempotencyKey===item.idempotencyKey || sameAttempt(p,item));
      if(existing)queued=existing.idempotencyKey;
      else box.pending.push(item);
    });
    window.dispatchEvent(new Event(microOutboxChanged));
    throw new MicroPendingError(queued);
  }
}

export async function microSyncStatus(owner:string) {
  const box=await readAccountData<Box>(owner,key())??empty();
  const unverified=!box.unverifiedSeen && await unverifiedPending(owner);
  return {unverified,latest:box.recent?.[box.recent.length-1]?.id,pending:box.pending.length,unseen:box.history.filter(h=>!h.seen).map(h=>h.reason)};
}
export async function acknowledgeMicroHistory(owner:string) {
  await edit(owner,box=>{ box.unverifiedSeen=true; for(const h of box.history)h.seen=true; });
}

// Multiple tabs may send the same key. Server idempotency is authoritative.
// Resolve only the matching key in a transaction, preserving concurrent enqueues.
export async function replayMicro(owner:string,active:()=>boolean) {
  try { await waitForRelease(); } catch { return 0; }
  const snapshot=await readAccountData<Box>(owner,key());
  let accepted=0,resolved=false;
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
      if(!active() || !definitiveMicroRejection(error))break;
      reason=error.status===409?"revision":[403,404].includes(error.status)?"access":"invalid";
    }
    if(!active())break;
    await edit(owner,box=>{
      const index=box.pending.findIndex(p=>p.idempotencyKey===item.idempotencyKey);
      if(index<0)return;
      const [record]=box.pending.splice(index,1);
      resolved=true;
      box.recent=[...(box.recent??[]),{id:record.idempotencyKey,outcome}].slice(-64);
      if(reason){
        const {pathId,unitId,stepId,expectedRevision,idempotencyKey}=record;
        box.history.push({pathId,unitId,stepId,expectedRevision,idempotencyKey,reason,time:Date.now()});
      }
    });
  }
  if(resolved){
    const channel=resolutionChannel(owner);
    channel?.postMessage(null);
    channel?.close();
    window.dispatchEvent(new Event(microOutboxChanged));
  }
  return accepted;
}
