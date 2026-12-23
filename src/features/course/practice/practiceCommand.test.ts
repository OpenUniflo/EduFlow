import {afterEach,describe,expect,it,vi} from "vitest";
import {practiceLifecycle} from "@/shared/learning/practiceLifecycle";
import {submitPractice} from "./practiceCommand";
import {deliveryActions,submitDelivery,withdrawDelivery} from "../classroom/practiceCommands";
import type {PracticeDelivery} from "../classroom/model";

const {send}=vi.hoisted(()=>({send:vi.fn()}));
vi.mock("../classroom/client",()=>({classRequest:send}));
afterEach(()=>{vi.unstubAllGlobals();send.mockReset();});

const scope={owner:"a",course:"c",task:"t",delivery:"d",revision:2};
const payloads=[
  {kind:"answer",text:"A private sentence"},
  {kind:"answer",text:"https://example.invalid/sample"},
  {kind:"code",code:"sample"},
  {kind:"workflow",runId:"run",workflowSnapshot:{revision:1}},
  {kind:"workflow",runId:"run",caseResults:[{caseId:"a",output:"sample"}]},
];

describe("A56 practice command",()=>{
  it.each(payloads)("coalesces concurrent sends and recovers only an identical unacknowledged $kind",async payload=>{
    const store=new Map<string,string>();
    vi.stubGlobal("sessionStorage",{getItem:(k:string)=>store.get(k),removeItem:(k:string)=>store.delete(k),
      setItem:(k:string,x:string)=>store.set(k,x)});
    const fail=vi.fn(async (_id:string)=>{throw Error("lost");});
    const once=submitPractice(scope,payload,fail);
    expect(submitPractice(scope,payload,fail)).toBe(once);
    await expect(submitPractice(scope,{...payload,changed:true},fail)).rejects.toThrow("正在提交");
    await expect(once).rejects.toThrow("lost");
    expect(fail).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(1);
    expect([...store.values()].join("")).not.toContain("private sentence");
    vi.resetModules();
    const {submitPractice:reload}=await import("./practiceCommand");
    const key=fail.mock.calls[0][0];
    const echo=async(id:string)=>id;
    for(const change of [{owner:"b"},{course:"other"},{task:"other"},{delivery:"other"},{revision:3},{previous:"another"},{action:"action"}])
      expect(await reload({...scope,...change},payload,echo)).not.toBe(key);
    expect(await reload(scope,payload,echo)).toBe(key);
    expect(store.size).toBe(0);
    expect(await reload(scope,payload,echo)).not.toBe(key);
    await expect(reload(scope,payload,fail)).rejects.toThrow();
    expect(await reload(scope,{...payload,inputs:{field:"other"}},echo)).not.toBe(fail.mock.calls[1][0]);
  });

  it.each(["accepted","submitted","needs_revision"] as const)("allows authorized withdrawal of an earlier %s without editing its work",async status=>{
    const d={started:true,id:"delivery",releaseId:"r",blocked:null,task:{courseId:"c",id:"t"},
      latest:{id:"current",status:"accepted"},history:[{id:"current",status:"accepted"},{id:"old",status},{id:"gone",withdrawn_at:"yesterday"}]} as unknown as PracticeDelivery;
    expect(deliveryActions(d).viewOnly).toBe(true);
    expect(()=>submitDelivery("a",d,{version:2},{})).toThrow("待批阅");
    expect(()=>withdrawDelivery(d,"unknown")).toThrow();
    expect(()=>withdrawDelivery(d,"gone")).toThrow();
    await withdrawDelivery(d,"old");
    expect(send).toHaveBeenCalledWith("withdraw",{},{id:"old",source:"panel"});
    expect(practiceLifecycle().canWithdraw({withdrawn:true})).toBe(false);
    expect(practiceLifecycle().canWithdraw({withdrawnAt:"yesterday"})).toBe(false);
  });
});
