import { expect, it } from "vitest";
import { relationView } from "./courseSurface";
import type { ClassCourseMap } from "./courseMap";

const tasks=["one","two","unmarked","last","other"].map(id=>({id,title:"Task "+id}));
const point={id:"p",title:"Point",content:"",materials:[],tasks:tasks.slice(0,3)};
const map: ClassCourseMap={
  title:"Course",
  chapters:[
    {id:"first", title:"First",nodes:[point]},
    {id:"second",title:"Second",nodes:[{...point,id:"q",tasks:tasks.slice(3)},point]},
  ],
  relations:[{id:"pq",source:"p",target:"q",strength:"hard"}],
};
const marks=new Map([["last","Final"],["two",""],["one","Note"],["other","Extra"]]);
const plan=[{source:"one",target:"two"},{source:"two",target:"last"},{source:"one",target:"last"}];

it("uses visible teaching order, never flag order, point count or the number of occurrences",()=>{
  const view=relationView(map,marks);
  expect([...view.cards.keys()]).toEqual(["one","two","last","other"]);
  expect(view.cards.get("one")?.place.chapterId).toBe("first");
  expect(view.cards.get("two")?.title).toBe("Task two");
  expect(view.links).toEqual([]);
  expect(relationView(map,undefined,plan).cards.size).toBe(0);
  expect(relationView(map,undefined).available).toBe(false);
  expect(relationView(map,new Map()).available).toBe(true);
});

it("ignores declared outputs, saved uses and prerequisites, including when both endpoints are marked",()=>{
  const original={...map,outputs:{versions:[{taskId:"one",version:1}],uses:[{source:"one",target:"last"}]},
    outputPlan:[{id:"last",outputContract:{references:[{taskId:"one"}]}}]};
  expect(relationView(original,marks).links).toEqual([]);
  expect(relationView(original,marks,plan).links).toEqual(plan);
  expect(original.outputs.versions).toHaveLength(1);
  expect(original.relations).toEqual(map.relations);
});

it("traces every explicit upstream branch including neighbors on the same point without changing slots",()=>{
  const view=relationView(map,marks,plan,{chain:"last",selected:"two"});
  expect(view.links).toEqual(plan);
  expect(view.selected).toBe("two");
  expect(view.visible).toEqual(new Set(["one","two","last"]));
  expect([...view.cards.keys()]).toEqual(["one","two","last","other"]);
  expect(relationView(map,marks,plan,{chain:"stale"}).visible.size).toBe(4);
});

it("removes unmarked and unavailable endpoints and never leaks their labels or transitively joins their neighbors",()=>{
  const allowed=new Map([["one","submitted"],["last","not_started"]]);
  const view=relationView(map,marks,plan.slice(0,2),{states:allowed,chain:"two",selected:"two"});
  expect([...view.cards.keys()]).toEqual(["one","last"]);
  expect(view.links).toEqual([]);
  expect(view.chain).toBeUndefined();
  expect(view.selected).toBeUndefined();
  const removed=new Map(marks);
  removed.delete("two");
  expect(relationView(map,removed,plan).links).toEqual([plan[2]]);
  expect(relationView(map,marks,plan).links).toEqual(plan);
});

it("shows the same connected chain from either end and the middle, preserving full layout slots",()=>{
  const full=relationView(map,marks,plan);
  for(const chain of ["one","two","last"]){
    const view=relationView(map,marks,plan,{chain});
    expect(view.links).toEqual(plan);
    expect(view.visible).toEqual(new Set(["one","two","last"]));
    expect(view.structure).toBe(full.structure);
  }
});
