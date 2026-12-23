import {describe,expect,it} from "vitest";
import {draftTask,simulateCourse} from "@/features/course/classroom/courseSimulation";
import {courseStops} from "@/features/course/classroom/courseStops";
import {runtime,nodes} from "./fixtures/plan-c/learnerSurface";

describe("A52/A55 read-only preview",()=>{
  const points=["a","b","c"].map(id=>({...nodes[0],id,tasks:[{...nodes[0].tasks[0],id,required:id!=="a"}]}));
  const snapshot={title:"Sample",chapters:[{id:"ch",title:"Sample",nodes:points}]};
  const tasks=points.map(({id})=>draftTask({...runtime,assignments:[{...runtime.assignments[0],id,
    pointPlacement:{nodeId:id,required:id!=="a"}}]},snapshot,id)!);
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
      const preview=simulateCourse({...snapshot,relations:[{id:"link",source:"b",target:"c",
        strength:"hard",condition}]},tasks,"c",1,[],{tasks:{b:"accepted"}});
      expect(preview.eligibility(tasks[2]).canStart).toBe(condition.kind!=="mastered");
    }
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
  it("A73 one selected input cannot stand in for a second",()=>{
    const task={...tasks[1],outputContract:{outputs:[],references:["x","y"].map(input=>({taskId:"a",outputId:input,input,required:true}))}};
    for(const y of ["missing","expired","revoked","wrongType","valid"] as const){
      const view=simulateCourse(snapshot,[task],"c",1,[],{inputs:{b:{x:"valid",y}}});
      expect(view.eligibility(task).missingInputs).toEqual(y==="valid"?[]:["y"]);
    }
  });
  it("A73 a missing output restricts the consuming operation only",()=>{
    const task={...tasks[1],outputContract:{outputs:[],references:[{taskId:"a",outputId:"note",input:"answer",required:true}]}};
    const before=simulateCourse(snapshot,[task],"c",1,[],{});
    expect(before.eligibility(task)).toMatchObject({canStart:true,missingInputs:["answer"]});
    expect(before.progress.nextPointId).toBe("b");
    const after=simulateCourse(snapshot,[task],"c",1,[],{inputs:{b:{answer:"valid"}}});
    expect(after.eligibility(task)).toMatchObject({canStart:true,missingInputs:[]});
    expect(after.progress).toEqual(before.progress);
  });
});
