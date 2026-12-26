import {z} from "zod";
import {activePracticeLinks,movePractice} from "../../src/features/course/authoring/practiceLinks.js";
import {stableJson} from "../../src/features/course/classroom/assessment.js";
import type {SavedCourseDraft} from "./classPractice.js";
import {ApiError} from "./http.js";

const id=z.string().min(1).max(180);
const move=z.strictObject({taskId:id,pointId:id,required:z.boolean(),confirmed:z.literal(true)});
const link=z.strictObject({taskId:id,pointId:id});
export const changedPractice=()=>new ApiError(409,"practice_location_changed","任务或原位置已变化，请重新打开课程核对。");

/** Recompute the confirmed transition from the authenticated previous draft.
 * The following save locks that same revision and verifies it again. */
export function checkedPracticeLinks(payload:SavedCourseDraft,previous:SavedCourseDraft|undefined,
  base:SavedCourseDraft["state"]|undefined,command:unknown,enabled:boolean){
  const before=previous?.state??base;
  const source=payload.state.practiceLinks??before?.practiceLinks;
  if(source===undefined && command===undefined)return;
  if(!enabled)throw changedPractice();
  const parsed=z.array(link).safeParse(source);
  if(!parsed.success)throw changedPractice();
  const links=activePracticeLinks(payload.previewRuntime,parsed.data);
  if(command===undefined){
    const retained=activePracticeLinks(payload.previewRuntime,before?.practiceLinks);
    if(stableJson(links)!==stableJson(retained))throw changedPractice();
    payload.state.practiceLinks=retained;
    return;
  }
  const proposal=move.safeParse(command);
  if(!proposal.success || !previous)throw changedPractice();
  const expected=movePractice(previous.previewRuntime,previous.state,proposal.data);
  const rt=payload.previewRuntime;
  if(!expected || stableJson(expected.practiceLinks)!==stableJson(links)
    || stableJson(expected.assignments)!==stableJson(rt.assignments)
    || stableJson(expected.assignmentCoverages)!==stableJson(rt.assignmentCoverages)
    || stableJson(payload.state.assignments)!==stableJson(rt.assignments)
    || stableJson(payload.state.assignmentCoverages)!==stableJson(rt.assignmentCoverages)
    || stableJson(previous.previewRuntime.assignmentDependencies)!==stableJson(rt.assignmentDependencies)
    || stableJson(previous.previewRuntime.curriculumCoverages)!==stableJson(rt.curriculumCoverages)
    || stableJson(previous.state.addedDependencies)!==stableJson(payload.state.addedDependencies)
    || stableJson(previous.state.removedDependencyIds)!==stableJson(payload.state.removedDependencyIds)
    || stableJson(previous.state.openChapterIds)!==stableJson(payload.state.openChapterIds))
    throw changedPractice();
  return proposal.data;
}
