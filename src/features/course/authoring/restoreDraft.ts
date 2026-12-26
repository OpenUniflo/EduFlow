import type { CourseRuntimeData } from "../runtime/courseRuntime";
import type { CourseAuthoringDraftRead } from "./CourseAuthoringDraftRepository";
import { emptyCourseAuthoringDraft } from "./courseAuthoringDraft";
import { editionPractice } from "./editionPractice";
import { editionDraft } from "./editionDraft";
import { resumeCourseMicro } from "./microEdits";

/** The saved projection may supply positions, never the current course identity
 * or edition. Class overlays have an empty curriculum as their base. */
export function restoreDraft(runtime:CourseRuntimeData, read:CourseAuthoringDraftRead, preview:boolean) {
  const {draft, baseMicroPaths = []} = read;
  const id = runtime.course.id;
  if (draft && (draft.state.courseId !== id || draft.previewRuntime.course.id !== id))
    throw Error("草稿与当前课程不匹配，请重新打开课程。");
  const scoped = runtime.course.classScoped === true;
  const useEdition = preview && !scoped;
  // An unavailable map supplies no pins. Existing positions need explicit
  // author review before a new version can be issued.
  const state = draft?.state ?? (useEdition && runtime.editionMap
    ? editionDraft(id,runtime.editionMap,runtime.revision) : emptyCourseAuthoringDraft(id));
  if (useEdition && state.baseRevision && state.baseRevision !== runtime.revision)
    throw Error("已发布版本有更新，请核对草稿基版。");
  const base = draft && !scoped
    ? {...draft.previewRuntime,course:runtime.course,editionMap:runtime.editionMap,revision:runtime.revision}
    : useEdition && !draft ? editionPractice(runtime,read.practiceSource,true) : runtime;
  const restored = scoped ? state : useEdition ? resumeCourseMicro(state,baseMicroPaths)
    : state.microPathsEdited ? state : {...state,microPaths:baseMicroPaths};
  return {base,state:restored,revision:draft?.revision ?? 0};
}
