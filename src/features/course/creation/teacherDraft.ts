import type { KnowledgeGraph } from "@/features/knowledge/types";
import { emptyCourseAuthoringDraft, type CourseAuthoringDraftState } from "../authoring/courseAuthoringDraft";
import { platformReferences } from "../learningPoints/platformReferences";
import type { CourseRuntimeData } from "../runtime/courseRuntime";

/** The creator edits the outline. Retain existing revision pins, course additions
 * and assets. Do not silently flatten work that only the full editor can render. */
export function teacherDraft(outline:CourseRuntimeData, graph:KnowledgeGraph,
  prior?:{runtime:CourseRuntimeData;state:CourseAuthoringDraftState}) {
  const state=prior?.state ?? emptyCourseAuthoringDraft(outline.course.id);
  const base=prior?.runtime;
  if (state.courseId!==outline.course.id || (base && base.course.id!==outline.course.id))
    throw Error("课程已切换，请重新打开草稿。");
  const ids = new Set(outline.curriculumCoverages.map(c=>c.nodeId));
  const removed = base?.curriculumCoverages.some(c=>!ids.has(c.nodeId));
  // The wizard cannot confirm the impact of deleting advanced content.
  if (base && (base.course.classScoped || base.course.lifecycle==="published" ||
      state.addedChapters.length || state.addedKnowledgeCandidates.length ||
      state.addedKnowledgeNodeIds.length || state.removedChapterIds.length ||
      state.removedKnowledgeNodeIds.length || Object.keys(state.chapterUpdates).length ||
      Object.keys(state.knowledgeChapterOverrides).length || state.chapterOrder.length ||
      (removed && (base.assignments.length || base.materials.length || state.addedDependencies.length ||
        state.requiredReadings?.length || state.microPaths?.length ||
        Object.entries(state.pointReferences??{}).some(([id,ref])=>!ids.has(id) && ref.supplement)))))
    throw Error("已有课程编排或关联内容。请打开课程草稿，在编辑器中核对后修改。");
  const review = platformReferences(state,[...ids],graph);
  if(base && review.pending.some(id=>base.curriculumCoverages.some(c=>c.nodeId===id)))
    throw Error("已有学习点缺少原版依据，请打开课程编辑器核对引用，再保存新版本。");
  const runtime = base ? {
    ...base,
    course:{...base.course, ...outline.course},
    chapters:outline.chapters,lessons:outline.lessons,curriculumCoverages:outline.curriculumCoverages,
    curriculumSequences:outline.curriculumSequences,targetKnowledge:outline.targetKnowledge,
  } : outline;
  return {runtime,state:review.next};
}
