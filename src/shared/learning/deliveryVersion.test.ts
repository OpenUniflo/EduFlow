import { describe, expect, it } from "vitest";
import { currentDeliveries, deliveriesForTask, deliveriesForEdition, issuedOutputSources } from "./deliveryVersion";

describe("class prerequisite identity", () => {
  const old = { taskId: "a", revision: 2, id: "old", publishedAt: "2026-01-02", roundNumber: 1 };
  const redo = { ...old, id: "redo", roundNumber: 2 };
  const next = { ...old, taskId: "b", revision: 3, id: "target", publishedAt: "2026-01-03" };

  it("names only referenced outputs within the exact revision and round", () => {
    const rows = [old,redo,next].map(d=>({...d,title:d.id}));
    const references = [{taskId:"a"},{taskId:"a"}];
    expect(issuedOutputSources(rows,2,1,references)).toEqual([{id:"a",title:"old",deliveryId:"old"}]);
    expect(issuedOutputSources(rows,2,2,references)).toEqual([{id:"a",title:"redo",deliveryId:"redo"}]);
    expect(issuedOutputSources(rows,3,1,references)).toEqual([]);
    expect(issuedOutputSources(rows,2,1,[])).toEqual([]);
    expect(deliveriesForEdition(rows, 3).get("a")?.id).toBe("redo");
    expect(deliveriesForTask(rows, next).has("a")).toBe(false);
  });

  it("uses the current round even when only a previous round passed", () => {
    for (const rows of [[old, redo], [redo, old]]) {
      expect(deliveriesForEdition(rows, 2).get("a")).toBe(redo);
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
    const rows = [next, redo, old];
    const display = deliveriesForEdition(rows, 3);
    expect(["missing", "a"].map(id => display.get(id)?.id)).toEqual([undefined, "redo"]);
    expect(deliveriesForTask(rows, next).has("a")).toBe(false);
  });

  it("cannot satisfy a historical edition with newer or unrelated work", () => {
    const rows = [old, next];
    const issued = deliveriesForTask(rows, old);
    expect(["b", "a"].map(id => issued.get(id)?.id)).toEqual([undefined, "old"]);
    expect(deliveriesForEdition(rows, 1).get("a")).toBeUndefined();
  });
});

it("isolates two classes and keeps an explicit historic delivery or fails closed", () => {
  const base = { classId:"a", courseId:"c", taskId:"t", revision:1, publishedAt:"2026-01-01" };
  const first = {...base, id:"first", roundNumber:1};
  const second = {...base, id:"second", roundNumber:2};
  const other = {...first, id:"other", classId:"b"};
  const rows = [first, other, second];
  expect(currentDeliveries(rows)).toEqual([second, other]);
  expect(currentDeliveries(rows).find(row => row.classId === base.classId)).toBe(second);
  expect(deliveriesForTask(rows, first).get("t")).toBe(first);
  for (const id of ["", "missing", "other"])
    expect(deliveriesForTask(rows, { ...first, id }).size).toBe(0);
  expect(deliveriesForTask(rows, { ...first, taskId: "different" }).size).toBe(0);
});
