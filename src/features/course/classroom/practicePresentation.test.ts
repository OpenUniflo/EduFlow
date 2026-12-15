import { it, expect } from "vitest";
import { latestCaseAttempts, publicationGroups } from "./practicePresentation";
import type { TaskExclusion } from "./model";

it("separates draft-only tasks even when the first validation error is a missing node", () => {
  const item = (id:string, field:TaskExclusion["field"]):TaskExclusion => ({id,title:id,node:"",field,reason:""});
  const list = [item("a","type"),item("b","cases"),item("c","knowledge"),item("d","knowledge")];
  expect(publicationGroups(list, ["c"])).toEqual({draftOnly:[list[0],list[2]], incomplete:[list[1],list[3]]});
  expect(publicationGroups([])).toEqual({draftOnly:[], incomplete:[]});
});

it("keeps only the newest matching attempt per case in assignment order", () => {
  const work = {definition:{workflowId:"w"}, digest:"d"};
  const row = (caseId:string,runId:string,workflowId="w",releaseId="r",digest="d",reviewId=runId) => ({
    digest,runId,caseId,input:{value:1},document:{definition:{workflowId}},
    selfReview:{caseId,runId:reviewId,releaseId}
  });
  const cases = [{id:"a"},{id:"b"},{id:"c"}];
  const history = [
    row("a","other","x"), row("b","changed","w","r","previous"), row("c","previous","w","r0"),
    row("a","mix","w","r","d","wrong"),row("b","b1"),row("a","a2"),row("a","a1")
  ];
  expect(latestCaseAttempts(history,cases,"r",work).map(x=>x.runId)).toEqual(["a2","b1"]);
  expect(latestCaseAttempts(history,cases,"r")).toEqual([]);
  expect(latestCaseAttempts(history,cases,"new",work)).toEqual([]);
});
