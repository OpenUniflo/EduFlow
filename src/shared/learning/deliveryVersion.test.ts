import { describe, expect, it } from "vitest";
import { currentDeliveries, deliveriesForTask, selectDelivery, issuedOutputSources, prerequisiteDeliveries } from "./deliveryVersion";

describe("class prerequisite identity", () => {
  const old = { taskId: "a", revision: 2, id: "old", publishedAt: "2026-01-02", roundNumber: 1 };
  const redo = { ...old, id: "redo", roundNumber: 2 };
  const next = { ...old, taskId: "b", revision: 3, id: "target", publishedAt: "2026-01-03" };

  it("names only referenced outputs within the exact revision and round", () => {
    const rows = [old,redo,next].map(d=>({...d,title:d.id}));
    const references = [{taskId:"a"},{taskId:"a"}];
    expect(issuedOutputSources(rows,2,1,references)).toEqual([{id:"a",title:"old"}]);
    expect(issuedOutputSources(rows,2,2,references)).toEqual([{id:"a",title:"redo"}]);
    expect(issuedOutputSources(rows,3,1,references)).toEqual([]);
    expect(issuedOutputSources(rows,2,1,[])).toEqual([]);
    expect(prerequisiteDeliveries(rows,3,["a"])).toEqual(["redo"]);
  });

  it("uses the current round even when only a previous round passed", () => {
    for (const rows of [[old, redo], [redo, old]]) {
      expect(prerequisiteDeliveries(rows, 2, ["a"])).toEqual(["redo"]);
    }
    const first={...old,releaseId:"r1"};
    const second={...redo,releaseId:"r2"};
    const target={...next,revision:2,releaseId:"rb",issuePeers:{a:[first.id,"r1"],b:[next.id,"rb"]}};
    const rows=[first,second,target];
    expect(deliveriesForTask(rows,target).get("a")).toBe(first);
    expect(deliveriesForTask([target,second],target).has("a")).toBe(false);
    expect(deliveriesForTask([{...first,releaseId:"reissued"},target],target).has("a")).toBe(false);
    expect(deliveriesForTask([{...first,classId:"other"},target],target).has("a")).toBe(false);
    expect(deliveriesForTask(rows,{...target,releaseId:"stale"}).size).toBe(0);
    const legacy={...target,issuePeers:undefined};
    expect(deliveriesForTask([first,legacy],legacy).get("a")).toBe(first);
    expect(deliveriesForTask([first,second,legacy],legacy).has("a")).toBe(false);
    expect(deliveriesForTask([{...second,issuePeers:{}},legacy],legacy).has("a")).toBe(false);
  });

  it("keeps earlier issued work on the latest map and respects dependency order", () => {
    expect(prerequisiteDeliveries([next, redo, old], 3, ["missing", "a"])).toEqual([undefined, "redo"]);
  });

  it("cannot satisfy a historical edition with newer or unrelated work", () => {
    expect(prerequisiteDeliveries([old, next], 2, ["b", "a"])).toEqual([undefined, "old"]);
    expect(prerequisiteDeliveries([old, next], 1, ["a"])).toEqual([undefined]);
  });
});

it("isolates two classes and keeps an explicit historic delivery or fails closed", () => {
  const base = { classId:"a", courseId:"c", taskId:"t", revision:1, publishedAt:"2026-01-01" };
  const first = {...base, id:"first", roundNumber:1};
  const second = {...base, id:"second", roundNumber:2};
  const other = {...first, id:"other", classId:"b"};
  const rows = [first, other, second];
  expect(currentDeliveries(rows)).toEqual([second, other]);
  expect(selectDelivery(rows, base, 1, "t")).toEqual(second);
  expect(selectDelivery(rows, base, 1, "t", "first")).toEqual(first);
  for (const id of ["", "missing", "other"]) expect(selectDelivery(rows, base, 1, "t", id)).toBeUndefined();
  expect(selectDelivery(rows, base, 1, "different", "first")).toBeUndefined();
});
