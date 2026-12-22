import {expect,it} from "vitest";
import {emptyCourseAuthoringDraft,addExistingKnowledge} from "../../src/features/course/authoring/courseAuthoringDraft";
import {copyReferencedPoint} from "../../src/features/course/learningPoints/reference";
import {assertSharedEdgesIntact,verifyReference,validateReferenceEdits} from "./courseReferences";

const source={node_id:"p",id:"rev",title:"Point",description:"Original"};
const ref={revisionId:"rev",title:"Point",description:"Original",supplement:"Addition"};
const draft={...addExistingKnowledge(emptyCourseAuthoringDraft("c"),"p","chapter"),pointReferences:{p:ref},
  knowledgeOrder:["before","p"],addedLinks:[{nodeId:"p",materialId:"article"}]};

it("allows only additions to the authentic pinned text",()=>{
  expect(verifyReference(ref,source,"p")).toBe("Original\n\nAddition");
  for(const override of [{title:"Other"},{description:""},{revisionId:"head"}])
    expect(()=>verifyReference({...ref,...override},source,"p")).toThrow();
  expect(()=>verifyReference(ref,source,"another")).toThrow();
});
it("creates an independent draft identity with course additions and no inherited progress",()=>{
  const copy=copyReferencedPoint(draft,"p","draft-copy","Edited");
  expect(copy.addedKnowledgeCandidates).toEqual([{id:"draft-copy",title:"Point",description:"Edited",
    chapterId:"chapter",copiedFrom:{nodeId:"p",revisionId:"rev"}}]);
  expect(copy.pointReferences).toEqual({});
  expect(copy.addedLinks[0].nodeId).toBe("draft-copy");
  expect(copy.knowledgeOrder).toEqual(["before","draft-copy"]);
  expect(draft.addedLinks[0].nodeId).toBe("p");
  expect(()=>copyReferencedPoint(copy,"p","draft-next","")).toThrow();
});
it("rejects attempts to unpin an existing position",async()=>{
  await expect(validateReferenceEdits({} as never,{...draft,pointReferences:{}},draft)).rejects.toThrow();
});

it("does not accept a new shared position without a pinned revision",async()=>{
  await expect(validateReferenceEdits({} as never,{...draft,pointReferences:{}},undefined))
    .rejects.toMatchObject({code:"reference_changed"});
});
it("protects original prerequisites from deletion and same-id overrides, allowing course additions",()=>{
  const shared=[{id:"original"}];
  const extra={id:"extra",source:"a",target:"b",reason:"Lesson",relation:"prerequisite" as const,strength:"soft" as const};
  expect(()=>assertSharedEdgesIntact({...draft,removedDependencyIds:["original"]},shared)).toThrow();
  expect(()=>assertSharedEdgesIntact({...draft,addedDependencies:[{...extra,id:"original"}]},shared)).toThrow();
  expect(()=>assertSharedEdgesIntact({...draft,addedDependencies:[extra]},shared)).not.toThrow();
});
