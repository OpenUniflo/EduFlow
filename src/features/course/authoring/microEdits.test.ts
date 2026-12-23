import { attachCopyPaths, prepareCopyPaths, selectCopySteps } from "./copyMicro";
import { copyReferencedPoint } from "../learningPoints/reference";
import { expect, it } from "vitest";
import {
  editCourseMicro,
  replaceCourseMicro,
  resumeCourseMicro,
} from "./microEdits";
import { emptyCourseAuthoringDraft } from "./courseAuthoringDraft";
import type { MicroLearningPath } from "@/features/learning/micro/microLearning";

const path: MicroLearningPath = {
  id: "p",
  courseId: "course",
  knowledgeId: "a",
  revision: 4,
  status: "published",
  scope: "course",
  title: "A",
  estimatedMinutes: 1,
  required: true,
  mode: "learn",
  units: [
    {
      id: "u",
      pathId: "p",
      title: "Unit",
      position: 0,
      required: true,
      estimatedMinutes: 1,
      steps: [
        {
          id: "s",
          kind: "explanation",
          title: "Step",
          body: "Body",
          transition: { retryStepId: "s", nextStepId: "t" },
        },
        { id: "t", kind: "summary", title: "End", body: "End" },
      ],
    },
  ],
};
const other = { ...path, id: "q", knowledgeId: "b" };
const state = {
  ...emptyCourseAuthoringDraft("course"),
  microPaths: [path, other],
};
it("does not retire an omitted path from another point or a legacy draft", () => {
  expect(
    editCourseMicro(state, "a", [{ ...path, title: "Changed" }]).microEdits,
  ).toEqual([{ id: "p", revision: 4 }]);
  const restored = resumeCourseMicro(
    { ...state, microPaths: [path], microPathsEdited: true },
    [other, path],
  );
  expect(restored.microPaths).toEqual([other, path]);
  expect(restored.microEdits).toEqual([]);
});
it("keeps the old identity, rewires the new steps and only archives the selected revision", () => {
  let count = 0;
  const copy = replaceCourseMicro(path, (prefix) => prefix + ++count);
  const [a, b] = copy.units[0].steps;
  expect(a.transition).toEqual({ retryStepId: a.id, nextStepId: b.id });
  expect(copy.units[0].pathId).toBe(copy.id);
  expect(copy.revision).toBeUndefined();
  expect(path.units[0].steps[0].transition?.nextStepId).toBe("t");
  const updated = editCourseMicro(state, "a", [copy, other]);
  expect(updated.microEdits).toEqual([
    { id: "p", revision: 4, archive: true },
    { id: copy.id },
  ]);
  expect(resumeCourseMicro(updated, [path, other]).microPaths).toEqual([
    other,
    copy,
  ]);
  expect(editCourseMicro(updated, "a", [other]).microEdits).toEqual([
    { id: "p", revision: 4, archive: true },
  ]);
});


const source:MicroLearningPath = {
  ...path, courseId:undefined,scope:"global",referenceCourseIds:["other"],
  units:[{...path.units[0],steps:path.units[0].steps.map(s=>({...s,transition:undefined}))},
    {...path.units[0],position:1,id:"optional",required:false,steps:[{id:"extra",kind:"summary",title:"Extra",body:"Extra"}]}],
};
const copyId="draft-copy";
const prepare=()=>prepareCopyPaths([source],"a","course",copyId);
it("keeps retained steps independent after omitting optional and required content",()=>{
  const [local]=prepare();
  const omitted=new Set([local.units[0].steps[0].id,local.units[1].steps[0].id]);
  const selected=selectCopySteps([local],omitted);
  expect(selectCopySteps(prepare(),omitted)).toEqual(selected);
  expect(selected[0]).toMatchObject({scope:"course",courseId:"course",knowledgeId:copyId,status:"draft"});
  expect(selected[0].referenceCourseIds).toBeUndefined();
  expect(selected[0].revision).toBeUndefined();
  expect(selected[0].id).not.toBe(source.id);
  expect(selected[0].units).toHaveLength(1);
  expect(selected[0].units[0].steps.map(s=>s.title)).toEqual(["End"]);
  expect(selected[0].units[0].steps[0].id).not.toBe("t");
  expect(source.units.map(unit=>unit.steps.length)).toEqual([2,1]);
  const supplement={...local,id:"additional",knowledgeId:"a",required:false};
  const draft=copyReferencedPoint({...emptyCourseAuthoringDraft("course"),
    microPathsEdited:true,microPaths:[supplement],addedKnowledgeNodeIds:[{nodeId:"a",chapterId:"one"}],
    pointReferences:{a:{revisionId:"v",title:"Point",description:"Body",supplement:""}}},"a",copyId,"Copy");
  const attached=attachCopyPaths(draft,copyId,selected);
  expect(attached.microPaths?.map(p=>p.knowledgeId)).toEqual([copyId,copyId]);
  expect(attached.microPaths?.map(p=>p.id)).toEqual(["additional",local.id]);
  expect(()=>attachCopyPaths(attached,copyId,selected)).toThrow();
  expect(()=>attachCopyPaths(draft,"a",selected)).toThrow();
});
it("refuses unverified sources, unsupported jumps and invalid partial units",()=>{
  for(const item of [path,{...source,classEdition:true},{...source,knowledgeId:"b"},
    {...source,status:"draft" as const},{...source,revision:undefined}])
    expect(()=>prepareCopyPaths([item],"a","course",copyId)).toThrow();
  expect(()=>selectCopySteps([path],new Set())).toThrow("跳转");
  expect(()=>selectCopySteps([source],new Set(["s","t"]))).toThrow("必修单元");
  expect(selectCopySteps([source],new Set(["s","t","extra"]))).toEqual([]);
});
