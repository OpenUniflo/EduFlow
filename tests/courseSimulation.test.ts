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
  it("A73 a missing output restricts the consuming operation only",()=>{
    const task={...tasks[1],outputContract:{outputs:[],references:[{taskId:"a",outputId:"note",input:"answer",required:true}]}};
    const before=simulateCourse(snapshot,[task],"c",1,[],{});
    expect(before.eligibility(task)).toMatchObject({canStart:true,missingInputs:["answer"]});
    expect(before.progress.nextPointId).toBe("b");
    const after=simulateCourse(snapshot,[task],"c",1,[],{inputs:{b:true}});
    expect(after.eligibility(task)).toMatchObject({canStart:true,missingInputs:[]});
    expect(after.progress).toEqual(before.progress);
  });
});
