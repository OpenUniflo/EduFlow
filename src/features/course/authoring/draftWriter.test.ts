import {expect,it,vi} from "vitest";
import {routeOnlyRuntime as base} from "../runtime/courseFoundation.fixture";
import {emptyCourseAuthoringDraft} from "./courseAuthoringDraft";
import {createDraftWriter} from "./draftWriter";
import type {CourseAuthoringDraftRepository} from "./CourseAuthoringDraftRepository";

const previous=emptyCourseAuthoringDraft(base.course.id);
const next={...previous,courseInfo:{title:"Revised",targetOutcome:"Goal"}};
it("serializes edit, undo and redo with acknowledged versions and matching previews",async()=>{
  const saveDraft=vi.fn<CourseAuthoringDraftRepository["saveDraft"]>(async(_,input)=>({
    revision:input.expectedRevision+1,updatedAt:"sample",
  }));
  const writer=createDraftWriter({saveDraft},base,3);
  const results=await Promise.all([writer.write(next),writer.write(previous),writer.write(next)]);
  expect(results).toEqual([4,5,6]);
  expect(saveDraft.mock.calls.map(([,draft])=>[draft.revision,draft.expectedRevision,draft.previewRuntime.course.title]))
    .toEqual([[3,3,"Revised"],[4,4,base.course.title],[5,5,"Revised"]]);
});
it("does not assume success after conflict, write to another course or flush queued edits after logout",async()=>{
  const saveDraft=vi.fn<CourseAuthoringDraftRepository["saveDraft"]>()
    .mockRejectedValueOnce(Error("conflict")).mockResolvedValue({revision:4,updatedAt:"sample"});
  const writer=createDraftWriter({saveDraft},base,3);
  await expect(writer.write(next)).rejects.toThrow("conflict");
  await expect(writer.write({...previous,courseId:"other"})).rejects.toThrow();
  expect(await writer.write(previous)).toBe(4);
  const last=writer.write(next);
  writer.close();
  expect(await last).toBeUndefined();
  expect(saveDraft.mock.calls.map(([,draft])=>draft.expectedRevision)).toEqual([3,3]);
});
