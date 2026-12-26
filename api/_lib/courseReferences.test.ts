import {expect,it} from "vitest";
import {emptyCourseAuthoringDraft,addExistingKnowledge} from "../../src/features/course/authoring/courseAuthoringDraft";
import {copyReferencedPoint,updateReferencedPoint} from "../../src/features/course/learningPoints/reference";
import {resolveReferences,assertPublicPoints,assertSharedEdgesIntact,verifyReference,validateReferenceEdits} from "./courseReferences";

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
  await expect(validateReferenceEdits({} as never,"teacher",{...draft,pointReferences:{}},draft)).rejects.toThrow();
});

it("does not accept a new shared position without a pinned revision",async()=>{
  await expect(validateReferenceEdits({} as never,"teacher",{...draft,pointReferences:{}},undefined))
    .rejects.toMatchObject({code:"reference_changed"});
});
it("protects original prerequisites from deletion and same-id overrides, allowing course additions",()=>{
  const shared=[{id:"original"}];
  const extra={id:"extra",source:"a",target:"b",reason:"Lesson",relation:"prerequisite" as const,strength:"soft" as const};
  expect(()=>assertSharedEdgesIntact({...draft,removedDependencyIds:["original"]},shared)).toThrow();
  expect(()=>assertSharedEdgesIntact({...draft,addedDependencies:[{...extra,id:"original"}]},shared)).toThrow();
  expect(()=>assertSharedEdgesIntact({...draft,addedDependencies:[extra]},shared)).not.toThrow();
});

it("upgrades explicitly without losing supplements and separates modified legacy bodies",()=>{
  const latest={...ref,revisionId:"v2",description:"Revised",supplement:""};
  const next=updateReferencedPoint(draft,"p",latest);
  expect(next.pointReferences?.p).toEqual({...latest,supplement:"Addition"});
  expect(draft.pointReferences.p).toEqual(ref);
  const old={...draft,pointReferences:undefined,learningNotes:{p:"Shortened"}};
  expect(()=>updateReferencedPoint(old,"p",latest)).toThrow(/副本/);
  const copy=updateReferencedPoint(old,"p",latest,"draft-other");
  expect(copy.pointReferences).toEqual({});
  expect(copy.learningNotes).toEqual({"draft-other":"Shortened"});
  expect(copy.addedLinks[0].nodeId).toBe("draft-other");
  expect(updateReferencedPoint({...old,learningNotes:{p:"Revised"}},"p",latest).learningNotes).toEqual({});
});

it("moves a practice-only placement to the copy without converting it into assessed knowledge",()=>{
  const task={id:"practice",courseId:"c",order:0,title:"Practice",description:"",requirements:[],
    expectedOutput:"Answer",acceptanceCriteria:[],mode:"instruction" as const,pointPlacement:{nodeId:"p",required:true}};
  const copy=copyReferencedPoint({...draft,assignments:[task],assignmentCoverages:[]},"p","draft-next","New");
  expect(copy.assignments?.[0].pointPlacement).toEqual({nodeId:"draft-next",required:true});
  expect(copy.assignmentCoverages).toEqual([]);
  expect(task.pointPlacement.nodeId).toBe("p");
});

it("moves only local, unpublished supplements when copying a class point",()=>{
  const path={id:"activity",knowledgeId:"p",courseId:"c",scope:"course" as const,title:"Sample",
    estimatedMinutes:1,mode:"learn" as const,required:true,status:"draft" as const,units:[]};
  const state={...draft,microPathsEdited:true,microPaths:[path]};
  expect(copyReferencedPoint(state,"p","draft-other","Body").microPaths?.[0].knowledgeId).toBe("draft-other");
  expect(updateReferencedPoint(state,"p",{...ref,revisionId:"rev2"}).microPaths).toEqual([path]);
  expect(path.knowledgeId).toBe("p");
  for(const override of [{revision:1},{courseId:"other"},{status:"published" as const}])
    expect(()=>copyReferencedPoint({...state,microPaths:[{...path,...override}]},"p","draft-other","Body")).toThrow();
  const published={...path,revision:1,status:"published" as const,units:[
    {id:"u",pathId:path.id,title:"Unit",position:1,estimatedMinutes:1,required:true,
      steps:[{id:"step",title:"Step",body:"Original",kind:"explanation" as const}]}]};
  const saved={...state,microPaths:[published],microEdits:[]};
  const next=updateReferencedPoint(saved,"p",{...ref,revisionId:"rev2"});
  expect(next.microPaths).toBe(saved.microPaths);
  expect(next.microEdits).toBe(saved.microEdits);
  expect(next.pointReferences?.p.supplement).toBe(ref.supplement);
  expect(()=>copyReferencedPoint(saved,"p","draft-other","Body")).toThrow();
  for(const override of [{revision:undefined},{courseId:"other"},{units:[]},{classEdition:true}])
    expect(()=>updateReferencedPoint({...saved,microPaths:[{...published,...override}]},"p",{...ref,revisionId:"rev2"})).toThrow();
});

it("keeps platform pins until the last position goes away",async()=>{
  for(const pointReferences of [undefined,{}]) {
    const next={...draft,pointReferences};
    await expect(validateReferenceEdits({} as never,"teacher",next,draft,new Set(["p"])))
      .rejects.toMatchObject({code:"reference_changed"});
    await expect(validateReferenceEdits({} as never,"teacher",next,draft,new Set())).resolves.toBeUndefined();
  }
});

it("keeps private and retired identities out of public placements and candidate lists",async()=>{
  const nodes=[
    {id:"open",scope:"global",status:"active"},
    {id:"private",scope:"user",status:"active"},
    {id:"old",scope:"global",status:"archived"},
  ];
  const db={from:()=>({select:()=>({in:(_:string,ids:string[])=>({data:nodes.filter(n=>ids.includes(n.id))})})})} as never;
  for(const id of ["private","old","missing"]) {
    await expect(assertPublicPoints(db,[id])).rejects.toMatchObject({code:"course_knowledge_invalid"});
  }
  for(const id of ["private","old","open"]) {
    await expect(assertPublicPoints(db,[id],[id])).rejects.toMatchObject({code:"course_knowledge_invalid"});
  }
  await expect(assertPublicPoints(db,["open","open","new"],["new"])).resolves.toBeUndefined();
});

it("A61 rechecks every copied revision even after the source position was removed", async () => {
  const copy = copyReferencedPoint(draft,"p","draft-copy","Edited");
  const calls: unknown[] = [];
  const db = { rpc: (name:string,args:unknown) => {
    calls.push([name,args]);
    return {data:[]};
  }} as never;
  await expect(validateReferenceEdits(db,"teacher",copy,draft)).rejects.toMatchObject({code:"reference_changed"});
  expect(calls).toEqual([["reusable_point_revisions",{
    p_actor:"teacher",p_audience:"draft",p_points:[{node_id:"p",revision_id:"rev"}],
  }]]);
});

it("A61 checks a fixed revision independently for public and classroom audiences", async () => {
  const row={id:"p",title:source.title,description:source.description,current_revision_id:"new",revision_id:"rev",authored:false};
  const db={rpc:(_:string,args:{p_audience:string})=>({data:args.p_audience==="class"?[row]:[]})} as never;
  await expect(resolveReferences(db,"teacher","class",draft,["p"],draft)).resolves.toMatchObject({notes:{p:"Original\n\nAddition"}});
  await expect(resolveReferences(db,"teacher","public",draft,["p"],draft)).rejects.toMatchObject({code:"reference_changed"});
  await expect(resolveReferences(db,"teacher","class",draft,["p"])).rejects.toMatchObject({code:"reference_changed"});
});

it("A61 checks class rights at save even while a public grant is still active",async()=>{
  const db={rpc:(_:string,args:{p_audience:string})=>({data:args.p_audience==="class"?[]:
    [{id:"p",title:source.title,description:source.description,current_revision_id:"rev",revision_id:"rev",authored:false}]})} as never;
  await expect(validateReferenceEdits(db,"teacher",draft,undefined,undefined,"class"))
    .rejects.toMatchObject({code:"reference_changed"});
  await expect(validateReferenceEdits(db,"teacher",draft,undefined,new Set(["p"]))).resolves.toBeUndefined();
  await expect(validateReferenceEdits(db,"teacher",{...draft,pointReferences:{}},undefined,new Set(["p"])))
    .rejects.toMatchObject({code:"reference_changed"});
});
