import { expect, it } from "vitest";
import { emptyCourseAuthoringDraft } from "./courseAuthoringDraft";
import { copyReferencedPoint } from "../learningPoints/reference";
import { readingRequirement, setReadingRequirement } from "./readingRequirement";

const state = {
  ...emptyCourseAuthoringDraft("course"),
  addedKnowledgeNodeIds: [{nodeId:"original",chapterId:"chapter"}],
  pointReferences:{original:{revisionId:"v1",title:"Title",description:"Original",supplement:""}},
  requiredReadings:["other"],
  readingSeconds:{other:90},
};
const copy = copyReferencedPoint(state,"original","draft-copy","Body");

it("only allows changing reading requirements on the independent placement",()=>{
  expect(()=>setReadingRequirement(state,"original",0)).toThrow("独立副本");
  expect(()=>setReadingRequirement(state,"missing",null)).toThrow();
  const timed=setReadingRequirement(copy,"draft-copy",60);
  const shorter=setReadingRequirement(timed,"draft-copy",10);
  const confirm=setReadingRequirement(shorter,"draft-copy",0);
  const optional=setReadingRequirement(confirm,"draft-copy",null);
  expect([timed,shorter,confirm,optional].map(s=>readingRequirement(s,"draft-copy"))).toEqual([60,10,0,null]);
  expect(shorter.requiredReadings).toEqual(["other","draft-copy"]);
  expect(optional.requiredReadings).toEqual(["other"]);
  expect(optional.readingSeconds).toEqual({other:90});
  expect(state.pointReferences.original.description).toBe("Original");
  expect(copy.requiredReadings).toEqual(["other"]);
});
it.each([-1,0.2,NaN,Infinity,86401])("rejects invalid seconds %s",seconds=>{
  expect(()=>setReadingRequirement(copy,"draft-copy",seconds)).toThrow();
});
it("validates the current saved body and allows removal of a requirement on an empty copy",()=>{
  const empty={...copy,learningNotes:{"draft-copy":" "}};
  expect(()=>setReadingRequirement(empty,"draft-copy",0)).toThrow();
  expect(setReadingRequirement(empty,"draft-copy",null).requiredReadings).toEqual(["other"]);
  expect(setReadingRequirement(copy,"draft-copy",86400).readingSeconds["draft-copy"]).toBe(86400);
});
