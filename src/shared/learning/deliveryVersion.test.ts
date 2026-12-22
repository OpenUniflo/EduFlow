import { describe, expect, it } from "vitest";
import { issuedOutputSources, prerequisiteDeliveries } from "./deliveryVersion";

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
  });

  it("keeps earlier issued work on the latest map and respects dependency order", () => {
    expect(prerequisiteDeliveries([next, redo, old], 3, ["missing", "a"])).toEqual([undefined, "redo"]);
  });

  it("cannot satisfy a historical edition with newer or unrelated work", () => {
    expect(prerequisiteDeliveries([old, next], 2, ["b", "a"])).toEqual([undefined, "old"]);
    expect(prerequisiteDeliveries([old, next], 1, ["a"])).toEqual([undefined]);
  });
});
