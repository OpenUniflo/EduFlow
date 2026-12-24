import { expect, it } from "vitest";
import {
  routeOnlyKnowledgeGraph as graph,
  routeOnlyRuntime as runtime,
} from "../runtime/courseFoundation.fixture";
import {
  applyCourseAuthoringDraft,
  emptyCourseAuthoringDraft,
} from "../authoring/courseAuthoringDraft";
import {
  acceptPlatformReferences,
  editPlatformPoint,
  platformReferences,
  prunePlatformReferences,
} from "./platformReferences";

const state = emptyCourseAuthoringDraft(runtime.course.id);
const { id, currentRevisionId, description } = graph.nodes[0];
it("proposes an explicit binding once per original without creating a placement", () => {
  const { pending, next } = platformReferences(
    { ...state, learningNotes: { [id]: description } },
    [id, id],
    graph,
  );
  expect(pending).toEqual([id]);
  expect(next.learningNotes).toEqual({});
  expect(next.pointReferences[id].revisionId).toBe(currentRevisionId);
  expect(next.addedKnowledgeNodeIds).toEqual([]);
  expect(applyCourseAuthoringDraft(runtime, next).curriculumCoverages).toEqual(
    runtime.curriculumCoverages,
  );
  const changed = {
    ...graph,
    nodes: [{ ...graph.nodes[0], currentRevisionId: "new" }],
  };
  expect(platformReferences(next, [id], changed)).toMatchObject({
    pending: [],
    next: { pointReferences: next.pointReferences },
  });
  expect(prunePlatformReferences(next, []).pointReferences).toEqual({});
});
it("rejects modified, missing and inaccessible sources", () => {
  expect(() =>
    platformReferences(
      { ...state, learningNotes: { [id]: "Shorter" } },
      [id],
      graph,
    ),
  ).toThrow(/副本/);
  expect(() => platformReferences(state, ["draft-missing"], graph)).toThrow(
    /不可用/,
  );
  expect(() =>
    platformReferences(state, [id], {
      ...graph,
      nodes: [{ ...graph.nodes[0], scope: "user" }],
    }),
  ).toThrow(/不可用/);
});
it("keeps lesson placements and material segments after a confirmed fork and save/reload", () => {
  const base = {
    ...runtime,
    lessons: [
      ...runtime.lessons,
      { ...runtime.lessons[0], id: "extra", order: 1 },
    ],
    curriculumCoverages: [
      ...runtime.curriculumCoverages,
      { ...runtime.curriculumCoverages[0], id: "other", lessonId: "extra" },
    ],
    materialKnowledgeCoverages: [
      {
        id: "link",
        materialId: "material",
        segmentId: "segment",
        role: "explain" as const,
        nodeId: id,
      },
    ],
  };
  const legacy = { ...state, learningNotes: { [id]: "My text" } };
  const review = platformReferences(legacy, [id, id], graph, base);
  expect(review.copies).toEqual({ [id]: "My text" });
  const next = acceptPlatformReferences(review, base, () => "draft-fork");
  expect(next.pointReferences).toEqual({});
  expect(next.learningNotes).toEqual({ "draft-fork": "My text" });
  const projected = applyCourseAuthoringDraft(base, next);
  for (const data of [projected, applyCourseAuthoringDraft(projected, next)]) {
    expect(data.curriculumCoverages).toEqual(
      base.curriculumCoverages.map((p) => ({ ...p, nodeId: "draft-fork" })),
    );
    expect(data.materialKnowledgeCoverages).toEqual([
      { ...base.materialKnowledgeCoverages[0], nodeId: "draft-fork" },
    ]);
  }
  expect(base.curriculumCoverages[0].nodeId).toBe(id);
});

it("edits only the supplement until a confirmed fork, including repeated saves", () => {
  const {next} = platformReferences(state,[id],graph,runtime);
  const original = structuredClone(next);
  const appended = editPlatformPoint(next,runtime,id,"Extra");
  expect(appended.pointReferences?.[id]).toEqual({...next.pointReferences[id],supplement:"Extra"});
  expect(editPlatformPoint(appended,runtime,id,"")).toEqual(next);
  const fork = editPlatformPoint(appended,runtime,id,"Changed","draft-copy");
  expect(editPlatformPoint(appended,runtime,id,"Changed","draft-copy")).toEqual(fork);
  expect(next).toEqual(original);
  expect(fork.pointReferences).toEqual({});
  expect(fork.addedKnowledgeCandidates).toEqual([expect.objectContaining({
    id:"draft-copy",description:"Changed",copiedFrom:{nodeId:id,revisionId:currentRevisionId},
  })]);
  const projected = applyCourseAuthoringDraft(runtime,fork);
  expect(projected.curriculumCoverages.map(c=>c.nodeId)).toEqual(["draft-copy"]);
  const edited = editPlatformPoint(fork,projected,"draft-copy","Revised");
  expect(edited.addedKnowledgeCandidates[0].description).toBe("Revised");
  expect(edited.learningNotes).toEqual({"draft-copy":"Revised"});
  expect(()=>editPlatformPoint(edited,projected,id,"Stale","draft-repeat")).toThrow();
  expect(()=>editPlatformPoint(state,runtime,id,"No verified source")).toThrow();
});

it("preserves task output contracts across an explicit copy without touching the released runtime", () => {
  const task = {id:"source",courseId:state.courseId,title:"Source",description:"",order:0,
    requirements:[],expectedOutput:"",acceptanceCriteria:[],mode:"instruction" as const,
    pointPlacement:{nodeId:id,required:true}};
  const source = {...task,outputContract:{outputs:[{type:"text" as const,id:"note",name:"Note",field:"answer"}],references:[]}};
  const consumer = {...task,id:"target",order:1,outputContract:{outputs:[],references:[
    {taskId:"source",outputId:"note",input:"answer",required:true},
  ]}};
  const base = {...runtime,assignments:[source,consumer]};
  const before = structuredClone(base);
  const {next} = platformReferences(state,[id],graph,base);
  const fork = editPlatformPoint(next,base,id,"Short","draft-private");
  const course = applyCourseAuthoringDraft(base,fork);
  expect(course.assignments.map(a=>a.pointPlacement?.nodeId)).toEqual(["draft-private","draft-private"]);
  expect(course.assignments.map(a=>a.outputContract)).toEqual(before.assignments.map(a=>a.outputContract));
  expect(base).toEqual(before);
});

it("explicit upgrade keeps course additions and does not change the pinned original or its tasks", async () => {
  const {upgradePinnedReference} = await import("./reference");
  const {next} = platformReferences(state,[id],graph,runtime);
  const appended = editPlatformPoint(next,runtime,id,"Course addition");
  const old = structuredClone(appended);
  const latest = {title:"Updated",revisionId:"revision-two",description:"Updated text",supplement:"Ignored"};
  const upgraded = upgradePinnedReference(appended,id,latest);
  expect(upgraded.pointReferences[id]).toEqual({...latest,supplement:"Course addition"});
  expect(appended).toEqual(old);
  expect(upgraded.addedKnowledgeCandidates).toEqual([]);
  expect(()=>upgradePinnedReference(state,id,latest)).toThrow();
  expect(()=>upgradePinnedReference({...appended,learningNotes:{[id]:"replacement"}},id,latest)).toThrow();
});

it("A42 moves the reading requirement to a fork without retaining a dangling original",()=>{
  const {next}=platformReferences({...state,requiredReadings:[id],readingSeconds:{[id]:45}},[id],graph,runtime);
  const copy=editPlatformPoint(next,runtime,id,"Independent","draft-fork");
  expect(copy.requiredReadings).toEqual(["draft-fork"]);
  expect(copy.readingSeconds).toEqual({"draft-fork":45});
  expect(next.readingSeconds).toEqual({[id]:45});
});
