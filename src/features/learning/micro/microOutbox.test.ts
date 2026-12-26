import {ApiMicroLearningRepository} from "./ApiMicroLearningRepository";
// The versioned outbox is exclusively the hosted progress transport.
vi.mock("@/shared/browser/release",async importOriginal=>({
  ...await importOriginal<typeof import("@/shared/browser/release")>(),browserFirstRelease:false,
}));
vi.mock("@/shared/atlasVisibility",()=>({coursePreviewEnabled:true}));
import {beforeEach,expect,it,vi} from "vitest";
import {ApiRequestError} from "@/shared/api/apiClient";
import {observationDelivery} from "./useStepObservation";
import {onMicroResolution,replayMicro,sendVersionedMicro,microSyncStatus,acknowledgeMicroHistory,MicroPendingError} from "./microOutbox";

const {store,api}=vi.hoisted(()=>({store:new Map(),api:vi.fn()}));
vi.mock("@/shared/api/apiClient",()=>({
  apiRequest:api,ApiResponseError:class extends Error{},
  ApiRequestError:class extends Error{constructor(readonly code:string,message:string,readonly status:number){super(message);}}
}));
vi.mock("@/shared/browser/accountStore",()=>({
  readAccountData:async(id:string)=>structuredClone(store.get(id)),
  updateAccountData:async(id:string,_:string,fn:(value:unknown)=>unknown)=>store.set(id,fn(structuredClone(store.get(id))))
}));
beforeEach(()=>{
  store.clear();
  api.mockReset().mockRejectedValue(new TypeError("offline"));
  vi.stubGlobal("window",new EventTarget());
  return ()=>vi.unstubAllGlobals();
});
const body={action:"complete-step",expectedUserId:"a",expectedRevision:1,unitId:"u",pathId:"p",stepId:"s",
  idempotencyKey:"743f8230-a9c1-4ebe-af68-4657e20326ce",submission:"answer"};
it("persists only versioned learning answers and replays the original key",async()=>{
  await expect(sendVersionedMicro({...body,actionRunId:"private"})).rejects.toThrow("offline");
  await expect(sendVersionedMicro({...body,expectedRevision:undefined})).rejects.toThrow("offline");
  expect(store.size).toBe(0);
  for(let i=0;i<2;i++)await expect(sendVersionedMicro({...body,token:"secret"})).rejects.toBeInstanceOf(MicroPendingError);
  expect(store.get("a").pending).toEqual([body]);
  expect(await replayMicro("b",()=>true)).toBe(0);
  expect(await replayMicro("a",()=>false)).toBe(0);
  api.mockResolvedValue({correct:true});
  expect(await replayMicro("a",()=>true)).toBe(1);
  expect(JSON.parse(api.mock.calls[api.mock.calls.length-1][1].body)).toEqual(body);
  expect(await replayMicro("a",()=>true)).toBe(0);
});
it("retains ambiguous outcomes, removes answer data on definitive rejection and never retries history",async()=>{
  await expect(sendVersionedMicro(body)).rejects.toBeInstanceOf(MicroPendingError);
  for(const status of [503,401,429,409]){
    api.mockRejectedValue(new ApiRequestError("rejected","no",status));
    await replayMicro("a",()=>true);
    expect((await microSyncStatus("a")).pending).toBe(status===409?0:1);
  }
  expect((await microSyncStatus("a")).unseen).toEqual(["revision"]);
  expect(JSON.stringify(store.get("a"))).not.toContain("answer");
  await acknowledgeMicroHistory("a");
  expect((await microSyncStatus("a")).unseen).toEqual([]);
  expect(store.get("a").history).toHaveLength(1);
});

it("retries the original observation after sign-in and stops a revoked visit without stopping later visits",async()=>{
  const storage:Record<string,string>={};
  vi.stubGlobal("navigator",{onLine:true});
  vi.stubGlobal("localStorage",Object.defineProperties(storage,{
    getItem:{value:(key:string)=>storage[key]},
    setItem:{value:(key:string,body:string)=>{storage[key]=body;}},
    removeItem:{value:(key:string)=>{delete storage[key];}},
  }));
  const visit=observationDelivery("a","first");
  const next=observationDelivery("a","second");
  const event={kind:"enter",eventId:"once",clientAt:new Date().toISOString(),classAccessId:"access-one",stepId:"check"};
  api.mockRejectedValueOnce(new TypeError("offline"))
    .mockRejectedValueOnce(new ApiRequestError("expired","sign in",401))
    .mockRejectedValueOnce(new ApiRequestError("micro_write_retry","busy",409))
    .mockResolvedValueOnce({recorded:true});
  await visit.record(event);
  await observationDelivery("b","other").replay();
  expect(api).toHaveBeenCalledTimes(1);
  for(let i=0;i<2;i++) {
    await visit.replay();
    expect(Object.keys(storage)).toHaveLength(1);
  }
  await visit.replay();
  expect(api.mock.calls.map(call=>JSON.parse(call[1].body))).toEqual(
    Array(4).fill({...event,action:"observe-step",expectedUserId:"a",visitId:"first"}));
  expect(Object.keys(storage)).toHaveLength(0);
  api.mockRejectedValueOnce(new ApiRequestError("observation_access_changed","revoked",403))
    .mockRejectedValueOnce(new ApiRequestError("observation_conflict","changed",409));
  await visit.record({...event,eventId:"denied"});
  await visit.record({...event,eventId:"later"});
  await next.record({...event,eventId:"conflict",classAccessId:"access-two"});
  await next.replay();
  expect(Object.keys(storage)).toHaveLength(0);
  expect(api).toHaveBeenCalledTimes(6);
  expect(JSON.parse(api.mock.calls[5][1].body)).toMatchObject({visitId:"second",eventId:"conflict"});
});

it.each([true,false])("restores only the matching local sync receipt after a late mount (correct=%s)",async correct=>{
  await expect(sendVersionedMicro(body)).rejects.toBeInstanceOf(MicroPendingError);
  api.mockResolvedValue({correct});
  await replayMicro("a",()=>true);
  const local=vi.fn(),foreign=vi.fn();
  const stop=onMicroResolution(body.idempotencyKey,local,"a");
  const other=onMicroResolution(body.idempotencyKey,foreign,"b");
  await vi.waitFor(()=>expect(local).toHaveBeenCalledWith(correct?"success":"retry"));
  window.dispatchEvent(new Event("focus"));
  await Promise.resolve();
  expect(local).toHaveBeenCalledTimes(1);
  expect(foreign).not.toHaveBeenCalled();
  expect(JSON.stringify(store.get("a"))).not.toContain("answer");
  stop();
  other();
});

it("resolves a suspended tab conservatively after the receipt has expired",async()=>{
  store.set("a",{pending:[],history:[]});
  const listener=vi.fn();
  const stop=onMicroResolution(body.idempotencyKey,listener,"a");
  await vi.waitFor(()=>expect(listener).toHaveBeenCalledWith("conflict"));
  stop();
});

it("reuses an unresolved answer across reloads but gives a new attempt after a replayed wrong answer",async()=>{
  const payload={paths:[{id:"p",revision:1}],pathProgress:[],unitProgress:[],viewer:"a"};
  const repository=new ApiMicroLearningRepository();
  api.mockResolvedValueOnce(payload);
  await repository.hydrate("a");
  const submit=(repo:ApiMicroLearningRepository)=>repo.completeStep("p","u","s","wrong");
  await expect(submit(repository)).rejects.toBeInstanceOf(MicroPendingError);
  const original=store.get("a").pending[0].idempotencyKey;
  const reopened=new ApiMicroLearningRepository();
  api.mockResolvedValueOnce(payload);
  await reopened.hydrate("a");
  await expect(submit(reopened)).rejects.toMatchObject({key:original});
  expect(store.get("a").pending).toHaveLength(1);
  api.mockResolvedValueOnce({correct:false,completed:false});
  expect(await replayMicro("a",()=>true)).toBe(1);
  expect(JSON.parse(api.mock.calls[api.mock.calls.length-1][1].body).idempotencyKey).toBe(original);
  await expect(submit(repository)).rejects.toBeInstanceOf(MicroPendingError);
  expect(store.get("a").pending).toHaveLength(1);
  expect(store.get("a").pending[0].idempotencyKey).not.toBe(original);
});

it("retains the original timing for queued duplicates and separates course, answer and version changes",async()=>{
  const pending={...body,clientDurationMs:300,contextCourseId:"course"};
  await expect(sendVersionedMicro(pending)).rejects.toBeInstanceOf(MicroPendingError);
  await expect(sendVersionedMicro({...pending,idempotencyKey:crypto.randomUUID(),clientDurationMs:800}))
    .rejects.toMatchObject({key:body.idempotencyKey});
  expect(api).toHaveBeenCalledTimes(1);
  expect(store.get("a").pending).toEqual([pending]);
  for(const change of [{contextCourseId:"another"},{expectedRevision:2},{submission:"other"}]){
    const idempotencyKey=crypto.randomUUID();
    await expect(sendVersionedMicro({...pending,...change,idempotencyKey})).rejects.toMatchObject({key:idempotencyKey});
  }
  expect(store.get("a").pending).toHaveLength(4);
});
