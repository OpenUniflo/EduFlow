import {describe, expect, it} from "vitest";
import {pointProgress, type Requirement, type VerifiedFact} from "./pointProgress";

const original:Requirement = {pointId:"p",release:null,stepId:"micro",revision:"1",contentVersion:"a",ruleVersion:"read",required:true,availability:"open",criterion:"step"};
const done:VerifiedFact = {...original,userId:"s",completedAt:50};
const practice:Requirement = {...original,release:"a/1",stepId:"work",criterion:"accepted"};
const submitted:VerifiedFact = {...practice,userId:"s",receipt:{status:"submitted",submittedAt:60}};
const input = {pointId:"p",userId:"s",original:[original],facts:[done],course:{release:"a/1",grantedAt:100,additions:[practice]}};

describe("learning point completion",()=>{
  it("retains the original and requires effective acceptance for this course only",()=>{
    const result=pointProgress({...input,knowledge:"mastered",facts:[done,submitted]});
    expect(result.base).toMatchObject({state:"mastered",completedAt:50});
    expect(result.course).toMatchObject({state:"learning",mastered:true,pending:[{reason:"review"}]});
    const accepted:VerifiedFact={...submitted,receipt:{status:"accepted",submittedAt:60,acceptedAt:75}};
    expect(pointProgress({...input,facts:[done,accepted]}).course).toMatchObject({state:"completed",completedAt:75,recognizedAt:100,mastered:false});
    for(const invalid of [{...accepted,release:"a/2"},{...accepted,release:"b/1"},
        {...accepted,receipt:{...accepted.receipt!,withdrawn:true}}]){
      expect(pointProgress({...input,facts:[done,invalid]}).course?.completedAt).toBeUndefined();
    }
  });
  it("does not accept a copy, course addition, another user or unverified revision",()=>{
    for(const change of [{pointId:"copy"},{release:"a/1"},{userId:"other"},{revision:"0"},{contentVersion:"b"},{ruleVersion:"other"}]){
      expect(pointProgress({...input,facts:[{...done,...change}]}).base.state).toBe("not_started");
    }
  });
  it("merges overlapping verified intervals and preserves the first threshold crossing",()=>{
    const facts=[{...done,windows:[[40,80],[10,60],[10,60],[100,110]] as const}];
    const upgraded={...original,revision:"2",compatible:["1"],minimumMs:65};
    const base=pointProgress({...input,original:[upgraded],facts}).base;
    expect(base).toMatchObject({state:"completed",completedAt:75,satisfied:[{elapsed:80}]});
    expect(pointProgress({...input,original:[{...upgraded,minimumMs:81}],facts}).base.pending[0].reason).toBe("duration");
    expect(pointProgress({...input,original:[upgraded],facts:[{...facts[0],completedAt:undefined}]}).base.completedAt).toBeUndefined();
  });
  it("keeps optional originals optional and does not grant mastery on submission",()=>{
    const result=pointProgress({...input,original:[],facts:[submitted],course:{...input.course,additions:[{...practice,criterion:"submitted"}]}});
    expect(result.base.state).toBe("optional");
    expect(result.course).toMatchObject({state:"completed",mastered:false});
  });
  it("does not expose closed steps or complete a pending course",()=>{
    for(const availability of ["closed","pending"] as const){
      const result=pointProgress({...input,course:{...input.course,additions:[{...practice,availability}]}});
      expect(result.course?.total).toBe(availability==="closed"?1:2);
      expect(result.course?.completedAt).toBeUndefined();
      if(availability==="closed")expect(JSON.stringify(result.course)).not.toContain("work");
    }
  });
  it("rejects overwritten originals and duplicated steps",()=>{
    expect(()=>pointProgress({...input,original:[original,original]})).toThrow();
    expect(()=>pointProgress({...input,course:{...input.course,additions:[original]}})).toThrow();
  });
});
