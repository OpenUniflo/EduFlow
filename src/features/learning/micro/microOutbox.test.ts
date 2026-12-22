import {beforeEach,expect,it,vi} from "vitest";
import {ApiRequestError} from "@/shared/api/apiClient";
import {replayMicro,sendVersionedMicro,microSyncStatus,acknowledgeMicroHistory,MicroPendingError} from "./microOutbox";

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
