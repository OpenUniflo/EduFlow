import {describe,expect,it} from "vitest";
import {teachingIssues} from "@/features/course/classroom/simulationIssues";
import {draftTask,simulateCourse} from "@/features/course/classroom/courseSimulation";
import {previewSources,inputConfirmation,type ExampleInput} from "@/features/course/classroom/simulationInputs";
import {courseStops} from "@/features/course/classroom/courseStops";
import {runtime,nodes} from "./fixtures/plan-c/learnerSurface";

describe("A52/A55 read-only preview",()=>{
  const points=["a","b","c"].map(id=>({...nodes[0],id,tasks:[{...nodes[0].tasks[0],id,required:id!=="a"}]}));
  const snapshot={title:"Sample",chapters:[{id:"ch",title:"Sample",nodes:points}]};
  const tasks=points.map(({id})=>draftTask({...runtime,assignments:[{...runtime.assignments[0],id,
    pointPlacement:{nodeId:id,required:id!=="a"}}]},snapshot,id)!);
  it("previews an assigned practice by task ID while keeping point prerequisites and required lessons",()=>{
    const point={...nodes[0],id:"point",tasks:[{...nodes[0].tasks[0],id:"assignment",practiceOnly:true,required:true}]};
    const map={...snapshot,chapters:[{...snapshot.chapters[0],nodes:[point]}]};
    const task=draftTask({...runtime,assignments:[{...runtime.assignments[0],id:"assignment",
      pointPlacement:{nodeId:point.id,required:true}}]},map,"assignment")!;
    const ready=simulateCourse(map,[task],"c",1,[],{});
    expect(ready.progress.nextTaskId).toBe(task.id);
    expect(ready.eligibility(task).canStart).toBe(true);
    expect(simulateCourse(map,[task],"c",1,[],{},
      {externalBlocks:[point.id]}).eligibility(task).canStart).toBe(false);
    expect(simulateCourse(map,[task],"c",1,[{pointId:point.id,id:"lesson",title:"Lesson",
      available:true,required:true,revision:1,steps:["step"]}],{}).eligibility(task).canStart).toBe(false);
  });
  it("keeps the denominator when a task is unissued, presents the actual student map and resets",()=>{
    const original=structuredClone(snapshot);
    const result=simulateCourse(snapshot,tasks,"c",1,[],{tasks:{b:"pending"}});
    expect(result.progress).toMatchObject({optional:["a"],pending:["b"],nextPointId:"c",learned:[]});
    expect(result.map.chapters[0].nodes[1].tasks).toEqual([]);
    expect(result.practice.steps).toHaveLength(2);
    const route=courseStops(result.map,new Set(),"preview",result.taskStates,new Set(),true,
      new Set(result.progress.optional),result.progress.waits);
    expect(route.steps.map(s=>s.stateLabel)).toEqual(["选学","待发放","未开始"]);
    expect(route.current?.id).toBe("c");
    expect(simulateCourse(snapshot,tasks,"c",1,[],{}).progress.nextPointId).toBe("b");
    expect(snapshot).toEqual(original);
  });
  it("keeps a mastery gate distinct from a specified accepted practice",()=>{
    for(const condition of [{kind:"mastered"},{kind:"completed"},{kind:"accepted",taskId:"b"}] as const){
      const map={...snapshot,relations:[{id:"link",source:"b",target:"c",strength:"hard" as const,condition}]};
      const decision={tasks:{b:"accepted" as const}};
      const facts={...decision,timeline:{issued:0,submitted:{b:2},reviewed:{b:3}}};
      const original=tasks.map(t=>t.id==="b"?{...t,acceptanceCriteria:["Original requirement"]}:t);
      const preview=simulateCourse(map,original,"c",1,[],facts,{reviewable:["b"]});
      expect(preview.eligibility(tasks[2]).canStart).toBe(condition.kind!=="mastered");
      expect(simulateCourse(map,tasks,"c",1,[],facts).eligibility(tasks[2]).canStart).toBe(false);
      expect(simulateCourse(map,tasks,"c",1,[],facts,{reviewable:["b"]}).eligibility(tasks[2]).canStart).toBe(false);
      expect(simulateCourse(map,original,"c",1,[],facts,{reviewable:[]}).eligibility(tasks[2]).canStart).toBe(false);
      expect(simulateCourse(map,original,"c",1,[],decision,{reviewable:["b"]}).eligibility(tasks[2]).canStart).toBe(false);
      const platform=simulateCourse(map,original,"c",1,[],decision,{platform:true,reviewable:["b"]});
      expect(platform.eligibility(tasks[2]).canStart).toBe(condition.kind!=="mastered");
      expect(platform.progress.times?.b?.completionTimeUnknown).toBe(true);
      expect(preview.progress.times?.b).toMatchObject({completedAt:3,recognizedAt:3});
      const prior=simulateCourse(map,original,"c",1,[],{...facts,
        timeline:{issued:4,submitted:{b:0},reviewed:{b:1}}},{reviewable:["b"]});
      expect(prior.progress.times?.b).toMatchObject({completedAt:1,recognizedAt:4});
    }
  });
  it("keeps the original prerequisite assumption separate from the current round and output scope",()=>{
    const source={...tasks[1],courseId:"c",releaseId:"A2",acceptanceCriteria:["Approved"],
      outputContract:{outputs:[{id:"note",name:"Note",type:"text" as const,field:"answer"}],references:[]}};
    const original={...source,releaseId:"A1"};
    const target={...tasks[2],courseId:"c",releaseId:"D1",prerequisites:["b"],
      outputContract:{outputs:[],references:[{taskId:"b",outputId:"note",input:"answer",required:true}]}};
    const selected=[source,target];
    const issues=teachingIssues([source,original,target].map(task=>({taskId:task.id,title:task.title,
      releaseId:task.releaseId,roundNumber:task===source?2:1,canReview:true,task,
      completion:{source:"explicit",criterion:"accepted"}})),selected,1);
    const scope={reviewable:["b"],issues};
    const current={tasks:{b:"accepted" as const},timeline:{submitted:{b:1},reviewed:{b:2}}};
    const unknown=simulateCourse(snapshot,selected,"c",1,[],current,scope);
    expect(unknown.eligibility(target)).toMatchObject({canStart:false,canRun:false,reason:expect.stringContaining("原发放")});
    expect(unknown.progress.waits?.c).toBe("unverifiedIssue");
    const originals={D1:{b:{releaseId:"A1",reviewed:3}}};
    const separate=simulateCourse(snapshot,selected,"c",1,[],{originals},scope);
    expect(separate.progress.learned).not.toContain("b");
    expect(separate.progress.waits?.c).toBeUndefined();
    expect(separate.eligibility(target)).toMatchObject({canStart:true,canRun:false,missingInputs:["answer"]});
    for(const item of [source,original]){
      const inputs={c:{answer:select(target,[target,item],"answer")}};
      const result=simulateCourse(snapshot,selected,"c",1,[],{originals,inputs},scope);
      expect(result.eligibility(target).canRun).toBe(item===original);
    }
    const changed=simulateCourse(snapshot,selected,"c",1,[],{originals:{D1:{b:{releaseId:"A2"}}}},scope);
    expect(changed.eligibility(target)).toMatchObject({canStart:false,reason:expect.stringContaining("通过前置")});
    const denied={...issues,prerequisites:issues.prerequisites.map(row=>({...row,canReview:false}))};
    expect(simulateCourse(snapshot,selected,"c",1,[],{originals},{issues:denied}).eligibility(target).canStart).toBe(false);
    expect(simulateCourse(snapshot,selected,"c",1,[],{...current,originals:{D2:originals.D1}},scope).eligibility(target).canStart).toBe(false);
  });
  it("A55 separates reading, base, added steps and starting without submission",()=>{
    const study={...snapshot,chapters:[{...snapshot.chapters[0],nodes:[{...points[1],readingRequired:true}]}]};
    const path={pointId:"b",id:"base",title:"B",available:true,required:true,revision:1,steps:["1"]};
    const activity=[path,{...path,id:"extra",sourceCourseId:"c",steps:["1","2","3"]}];
    const preview=(steps:string[])=>simulateCourse(study,tasks,"c",1,activity,
      {readings:{b:true},steps:{base:["1"],extra:steps},tasks:{b:"started"}});
    expect(preview(["1","2"]).eligibility(tasks[1]).canStart).toBe(false);
    const ready=preview(["1","2","3"]);
    expect(ready.progress.learning).toContain("b");
    expect(ready.progress.learned).toEqual([]);
    expect(ready.eligibility(tasks[1]).canStart).toBe(true);
    expect(ready.practice.submitted).toBe(0);
  });
  function select(task:typeof tasks[number],originals:typeof tasks,input:string,self=false) {
    const link=task.outputContract!.references.find(r=>r.input===input)!;
    const source=previewSources(task,link,originals,1).find(o=>o.self===self)!;
    const choice:ExampleInput={state:self?"provided":"valid",origin:source.key,version:1,value:"Sample "+input};
    return {...choice,confirmation:inputConfirmation(choice)};
  }
  it("A73 one selected input cannot stand in for a second",()=>{
    const properties={x:{type:"string"},y:{type:"string"}};
    const source={...tasks[0],courseId:"c",mode:"workflow" as const,outputSchema:{properties},
      outputContract:{outputs:["x","y"].map(id=>({id,name:id,type:"text" as const,field:id})),references:[]}};
    const task={...tasks[1],courseId:"c",mode:"workflow" as const,inputSchema:{properties},outputContract:{outputs:[],references:["x","y"].map(input=>({taskId:"a",outputId:input,input,required:true}))}};
    const originals=[source,task];
    const x=select(task,originals,"x"),selectedY=select(task,originals,"y");
    const input=(a:ExampleInput|"valid",b:ExampleInput|"valid")=>
      simulateCourse(snapshot,originals,"c",1,[],{inputs:{b:{x:a,y:b}}}).eligibility(task).missingInputs;
    expect(input("valid","valid")).toEqual(["x","y"]);
    expect(input({...x,version:2},selectedY)).toEqual(["x"]);
    expect(input({...x,state:"denied"},selectedY)).toEqual(["x"]);
    expect(input(x,x)).toEqual(["y"]);
    for(const y of ["missing","expired","revoked","wrongType","valid"] as const){
      const view=simulateCourse(snapshot,originals,"c",1,[],{inputs:{b:{x,y:{...selectedY,state:y}}}});
      expect(view.eligibility(task).missingInputs).toEqual(y==="valid"?[]:["y"]);
      expect(view.eligibility({...task,submissionMode:"definition"})).toMatchObject({
        canRun:y==="valid",canPrepareSubmit:true,missingSubmissionInputs:[],
      });
    }
  });
  it("A73 a missing output restricts the consuming operation only",()=>{
    const task={...tasks[1],courseId:"c",outputContract:{outputs:[],references:[{taskId:"a",outputId:"note",input:"answer",required:true}]}};
    const before=simulateCourse(snapshot,[task],"c",1,[],{});
    expect(before.eligibility(task)).toMatchObject({canStart:true,missingInputs:["answer"]});
    expect(before.progress.nextPointId).toBe("b");
    expect(before.eligibility(task)).toMatchObject({canRun:false,canPrepareSubmit:false});
    const supplied={...task,outputContract:{...task.outputContract,
      references:task.outputContract.references.map(r=>({...r,allowSelf:true}))}};
    const value=select(supplied,[supplied],"answer",true);
    const own={inputs:{b:{answer:value}}};
    for(const answer of ["provided" as const,{...value,value:"Edited"}, {...value,confirmation:undefined}])
      expect(simulateCourse(snapshot,[supplied],"c",1,[],{inputs:{b:{answer}}}).eligibility(supplied).canPrepareSubmit).toBe(false);
    expect(simulateCourse(snapshot,[supplied],"c",1,[],own).eligibility(supplied).canPrepareSubmit).toBe(true);
    expect(simulateCourse(snapshot,[task],"c",1,[],own).eligibility(task).canPrepareSubmit).toBe(false);
    const source={...tasks[0],courseId:"c",outputContract:{outputs:[{id:"note",name:"Note",type:"text" as const,field:"answer"}],references:[]}};
    const choice={inputs:{b:{answer:select(task,[source,task],"answer")}}};
    const unknown=simulateCourse(snapshot,[task],"c",1,[],choice);
    expect(unknown.eligibility(task).missingInputs).toEqual(["answer"]);
    const withheld=simulateCourse(snapshot,[source,task],"c",1,[],{...choice,tasks:{a:"pending"}});
    expect(withheld.eligibility(task).missingInputs).toEqual(["answer"]);
    const after=simulateCourse(snapshot,[source,task],"c",1,[],choice);
    expect(after.eligibility(task)).toMatchObject({canStart:true,missingInputs:[]});
    expect(after.progress).toEqual(simulateCourse(snapshot,[source,task],"c",1,[],{}).progress);
  });
  it("uses issued external blocks and rejects unverified shared practice",()=>{
    const denied=simulateCourse(snapshot,tasks,"c",1,[],{}, {externalBlocks:["b"]});
    expect(denied.eligibility(tasks[1]).canStart).toBe(false);
    expect(denied.progress.nextTaskId).not.toBe("b");
    expect(simulateCourse(snapshot,tasks,"c",1,[],{external:{b:true}},{externalBlocks:["b"]}).eligibility(tasks[1]).canStart).toBe(true);
    const study={...snapshot,chapters:[{...snapshot.chapters[0],nodes:[
      {...points[1],revisionId:"v1",tasks:[{...points[1].tasks[0],practiceOnly:false}]}]}]};
    const linked={...tasks[1],practicePointId:undefined,knowledge:[{id:"b",title:"B"}]};
    const pending=simulateCourse(study,[linked],"c",1,[],{});
    expect(pending.eligibility(linked).canStart).toBe(false);
    expect(pending.progress.nextTaskId).toBeUndefined();
    const learned=simulateCourse(study,[linked],"c",1,[],{points:{b:"learned"}});
    expect(learned.eligibility(linked).canStart).toBe(true);
    expect(learned.progress.nextTaskId).toBe("b");
  });
});
