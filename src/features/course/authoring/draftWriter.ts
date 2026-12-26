import type { CourseRuntimeData } from "../runtime/courseRuntime";
import type { CourseAuthoringDraftRepository } from "./CourseAuthoringDraftRepository";
import { applyCourseAuthoringDraft, type CourseAuthoringDraftState } from "./courseAuthoringDraft";

type Store = Pick<CourseAuthoringDraftRepository,"saveDraft">;

export function saveCourseDraft(store:Store,base:CourseRuntimeData,state:CourseAuthoringDraftState,revision:number,practiceMove?:import("./practiceLinks").PracticeMove) {
  if(state.courseId!==base.course.id) throw Error("课程已切换，请重新打开草稿。");
  return store.saveDraft(base.course.id,{
    state,previewRuntime:applyCourseAuthoringDraft(base,state),revision,expectedRevision:revision,...(practiceMove?{practiceMove}:{}),
  });
}

/** Undo and redo are writes too. Advance only after acknowledgement. A lost
 * response can cause a revision conflict but cannot overwrite another edit. */
export function createDraftWriter(store:Store,base:CourseRuntimeData,revision:number) {
  let tail=Promise.resolve();
  let closed=false;
  return {
    close(){closed=true;},
    write(state:CourseAuthoringDraftState) {
      const request=tail.then(async()=>{
        if(closed) return;
        const saved=await saveCourseDraft(store,base,state,revision);
        revision=saved.revision;
        if(!closed) return revision;
      });
      tail=request.then(()=>undefined,()=>undefined);
      return request;
    },
  };
}
