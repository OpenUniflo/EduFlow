import {describe, expect, it} from "vitest";
import {platformReceiptFacts,practiceStatus,meetsAssignmentRequirement} from "@/shared/learning/assignmentCompletion";
import {coursePositions, evaluateCoursePoint, pointProgress, pointTimes, type Requirement, type VerifiedFact} from "./pointProgress";

const original:Requirement = {pointId:"p",release:null,stepId:"micro",revision:"1",contentVersion:"a",ruleVersion:"read",required:true,availability:"open",criterion:"step"};
const done:VerifiedFact = {...original,userId:"s",completedAt:50};
const practice:Requirement = {...original,release:"a/1",stepId:"work",criterion:"accepted"};
const submitted:VerifiedFact = {...practice,userId:"s",receipt:{status:"submitted",submittedAt:60}};
const input = {pointId:"p",userId:"s",original:[original],facts:[done],course:{release:"a/1",grantedAt:100,additions:[practice]}};

describe("learning point completion",()=>{
  it("uses only the selected edition and matching receipt for practice completion, approval and clocks",()=>{
    const row={revision:"r",original_platform:false,matched:true,attempt_present:true,task_term:"submitted",
      attempt_term:"submitted",state_status:"submitted",result_outcome:"pending",submitted_at:"2025-05-03T01:02:03Z"};
    const first=platformReceiptFacts(row);
    expect(meetsAssignmentRequirement(first.status,first.completion.criterion)).toBe(true);
    expect(first).toMatchObject({status:"submitted",submitted_at:row.submitted_at,accepted_at:null});
    const passed={...row,state_status:"accepted",result_outcome:"passed"};
    const accepted=platformReceiptFacts(passed);
    expect(accepted).toMatchObject({status:"accepted",accepted_at:null});
    expect(practiceStatus({...accepted,revision:"r"},"new")).toBe("unverified");
    expect(practiceStatus({...accepted,revision:"r"},"r","accepted")).toBe("unverified");
    for(const change of [{task_term:"accepted"},{matched:false},{attempt_present:false},{result_outcome:"pending"},
      {task_term:null,attempt_term:null}])expect(platformReceiptFacts({...passed,...change}).status).toBe("unverified");
    const returned={...passed,task_term:null,attempt_term:null,state_status:"needs_revision",result_outcome:"failed"};
    expect(platformReceiptFacts(returned).status).toBe("unverified");
    const retry=platformReceiptFacts(returned,true);
    expect(retry).toMatchObject({status:"needs_revision",completion:{source:"unknown"},accepted_at:null,submitted_at:null});
    expect(meetsAssignmentRequirement(retry.status,retry.completion.criterion)).toBe(false);
    for(const change of [{matched:false},{attempt_present:false},{result_outcome:"pending"},{state_status:"accepted"},
      {attempt_term:"accepted",task_term:"submitted"}])expect(platformReceiptFacts({...returned,...change},true).status).toBe("unverified");
    const prior={...passed,task_term:null,attempt_term:null,original_platform:true};
    expect(platformReceiptFacts(prior)).toMatchObject({status:"accepted",completion:{criterion:"accepted",source:"legacy-platform"}});
    const old=platformReceiptFacts({...prior,state_status:"completed",attempt_present:false,result_outcome:null});
    expect(old).toMatchObject({status:"completed",accepted_at:null});
  });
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

describe("course projections use one set of requirements for status and time",()=>{
  const identity={actor:"s",pointId:"p",release:"release",revision:"1",grantedAt:100,legacyKnowledge:false};
  const task={id:"t",required:true,practiceOnly:true,criterion:"accepted" as const};
  it("distinguishes missing timestamps from zero, and never fills missing time from another step",()=>{
    const evaluate=(completedAt?:number)=>evaluateCoursePoint({...identity,
      paths:[{id:"m",required:true,complete:true,completedAt}],
      tasks:[{...task,status:"accepted",submittedAt:20,acceptedAt:30}]});
    expect(evaluate()).toMatchObject({complete:true,state:"completed",times:undefined});
    expect(evaluate(0).times).toEqual({baseCompletedAt:0,completedAt:30,recognizedAt:100});
    expect(pointTimes(evaluate())).toEqual({baseTimeUnknown:true,completionTimeUnknown:true});
    const changed=(time:number,passed:boolean)=>coursePositions({actor:"s",release:"c",revision:"v1",grantedAt:50,
      ids:["before","p"],assignments:[{id:"t",completionCriterion:"accepted",pointPlacement:{nodeId:"before",required:true}}],
      statuses:new Map([["t",passed?"accepted":"started"]]),taskFacts:{t:{revision:"v1",acceptedAt:new Date(7).toISOString()}},
      knowledge:new Map(),coverages:[],edges:[{source:"before",target:"p",strength:"hard"}],
      micro:new Map([["p",{facts:[{id:"base",required:true,completedAt:0},
        {id:"local",required:true,sourceCourseId:"c",completedAt:time}]}]])}).positions.get("p")!;
    expect(changed(15,true).times).toEqual({baseCompletedAt:0,completedAt:15,recognizedAt:50});
    expect(changed(15,false)).toMatchObject({complete:false,inProgress:true,times:{baseCompletedAt:0}});
    expect(changed(15,false).times?.completedAt).toBeUndefined();
    expect(changed(70,true).times).toEqual({baseCompletedAt:0,completedAt:70,recognizedAt:70});
    const historical=pointProgress({...input,original:[{...original,minimumMs:5}],
      facts:[{...done,completedAt:undefined,completedWithoutTime:true}]});
    expect(historical.base.pending[0].reason).toBe("duration");
  });
  it("reopens on return or withdrawal and retains independent start and base time",()=>{
    const evaluate=(status?:string,withdrawn=false)=>evaluateCoursePoint({...identity,
      paths:[{id:"m",required:true,completedAt:10}],
      tasks:[{...task,started:true,status,withdrawn,submittedAt:20,acceptedAt:30}]});
    expect(evaluate().inProgress).toBe(true);
    expect(evaluate("submitted")).toMatchObject({review:true,missingTasks:["t"],complete:false});
    expect(evaluate("needs_revision")).toMatchObject({returned:true,complete:false});
    expect(evaluate("accepted")).toMatchObject({complete:true,times:{completedAt:30,recognizedAt:100}});
    expect(evaluate("accepted",true)).toMatchObject({complete:false,times:{baseCompletedAt:10}});
    expect(evaluateCoursePoint({...identity,paths:[],tasks:[{...task,started:true}]}).inProgress).toBe(true);
    expect(evaluateCoursePoint({...identity,paths:[],tasks:[{...task,status:"accepted",withdrawn:true,started:true}]}))
      .toMatchObject({inProgress:true,complete:false,times:undefined});
    expect(evaluateCoursePoint({...identity,paths:[],tasks:[{...task,status:"unverified",unverified:true}]}))
      .toMatchObject({inProgress:false,complete:false,times:undefined});
    expect(evaluateCoursePoint({...identity,paths:[{id:"m",required:true,started:true}],tasks:[]}))
      .toMatchObject({inProgress:true,complete:false,microDue:true,times:undefined});
  });
  it("combines repeated task positions before deciding required work",()=>{
    const result=coursePositions({ids:["p"],knowledge:new Map([["p","learned"]]),
      assignments:[{id:"t",completionCriterion:"submitted"}],statuses:new Map(),micro:new Map(),edges:[],
      coverages:[false,true].map(required=>({nodeId:"p",assignmentId:"t",required}))});
    expect(result.positions.get("p")).toMatchObject({missingTasks:["t"],complete:false});
  });
});
