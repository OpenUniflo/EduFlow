import type { HomeCourseProjection } from "@/features/course/path/courseLearnerProjection";

const previewChapterLimit = 3;
const previewNodeLimit = 4;

/** Limit the display only. Counts and completion come from the same course projection as the full route. */
export function buildCoursePreview(course: Pick<HomeCourseProjection, "chapters" | "pointStates">) {
  const chapters = course.chapters.slice(0, previewChapterLimit).map(chapter => ({
    id: chapter.id,
    title: chapter.title,
    number: chapter.displayNumber,
    nodes: chapter.nodeIds.slice(0, previewNodeLimit),
    doneCount: chapter.learnedCount,
    totalCount: chapter.nodeIds.length,
    hiddenNodeCount: Math.max(0, chapter.nodeIds.length - previewNodeLimit)
  }));
  const totals = { done: 0, learning: 0, quiet: 0 };
  for (const point of course.pointStates?.values() ?? []) {
    if (point.complete) totals.done += 1;
    else if (point.inProgress) totals.learning += 1;
    else totals.quiet += 1;
  }
  return {
    chapters,
    totalChapters: course.chapters.length,
    hiddenChapterCount: course.chapters.length - chapters.length,
    totals,
    nodeCount: course.pointStates?.size ?? 0
  };
}
