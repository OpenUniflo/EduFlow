import type { CourseCurriculumContext, CourseSkillTreeNode, CurriculumChapter, CurriculumCoverage, CurriculumLesson } from "@/features/course/types";

export const CURRICULUM_ROLE_PRIORITY: Record<CurriculumCoverage["role"], number> = {
  introduce: 0,
  reinforce: 1,
  apply: 2,
  assess: 3
};

type CurriculumOrderContext = {
  lessonOrderById: ReadonlyMap<string, number>;
};

export function validateNonNegativeIntegerOrder(errors: string[], entity: string, id: string, order: number) {
  if (!Number.isInteger(order) || order < 0) errors.push(`${entity} ${id} has invalid order`);
}

export function validateUniqueOrders<T>(errors: string[], items: readonly T[], order: (item: T) => number, label: string) {
  if (new Set(items.map(order)).size !== items.length) errors.push(`${label} orders must be unique`);
}

/** Chapters and lessons each use course-wide orders. Only coverage order restarts per lesson. */
export function curriculumOrderErrors(runtime: {
  chapters: readonly CurriculumChapter[];
  lessons: readonly CurriculumLesson[];
  curriculumCoverages: readonly CurriculumCoverage[];
}) {
  const errors: string[] = [];
  runtime.chapters.forEach((chapter) => validateNonNegativeIntegerOrder(errors, "Chapter", chapter.id, chapter.order));
  validateUniqueOrders(errors, runtime.chapters, (chapter) => chapter.order, "Chapter");
  runtime.lessons.forEach((lesson) => validateNonNegativeIntegerOrder(errors, "Lesson", lesson.id, lesson.order));
  validateUniqueOrders(errors, runtime.lessons, (lesson) => lesson.order, "Lesson");
  const byLesson = new Map<string, CurriculumCoverage[]>();
  for (const coverage of runtime.curriculumCoverages) {
    if (!Number.isInteger(coverage.order) || coverage.order < 0) errors.push(`Coverage ${coverage.id} has invalid Lesson order`);
    const group = byLesson.get(coverage.lessonId);
    if (group) group.push(coverage);
    else byLesson.set(coverage.lessonId, [coverage]);
  }
  byLesson.forEach((coverages, lessonId) => validateUniqueOrders(errors, coverages, (coverage) => coverage.order, `CurriculumCoverage in Lesson ${lessonId}`));
  return errors;
}

export function compareCurriculumCoverages(left: CurriculumCoverage, right: CurriculumCoverage, context: CurriculumOrderContext) {
  return (context.lessonOrderById.get(left.lessonId) ?? Number.MAX_SAFE_INTEGER)
    - (context.lessonOrderById.get(right.lessonId) ?? Number.MAX_SAFE_INTEGER)
    || left.order - right.order
    || CURRICULUM_ROLE_PRIORITY[left.role] - CURRICULUM_ROLE_PRIORITY[right.role]
    || left.nodeId.localeCompare(right.nodeId)
    || left.id.localeCompare(right.id);
}

export function sortCurriculumCoverages(coverages: readonly CurriculumCoverage[], lessons: readonly CurriculumLesson[]) {
  const lessonOrderById = new Map(lessons.map((lesson) => [lesson.id, lesson.order]));
  return [...coverages].sort((left, right) => compareCurriculumCoverages(left, right, { lessonOrderById }));
}

export function selectPrimaryCurriculumCoverage(coverages: readonly CurriculumCoverage[], lessons: readonly CurriculumLesson[]) {
  const introduced = coverages.filter((coverage) => coverage.role === "introduce");
  return sortCurriculumCoverages(introduced.length ? introduced : coverages, lessons)[0];
}

export function compareCourseCurriculumContexts(left: CourseCurriculumContext, right: CourseCurriculumContext) {
  return left.lessonOrder - right.lessonOrder
    || left.order - right.order
    || CURRICULUM_ROLE_PRIORITY[left.role] - CURRICULUM_ROLE_PRIORITY[right.role]
    || left.nodeId.localeCompare(right.nodeId)
    || left.id.localeCompare(right.id);
}

export function compareCourseKnowledgeOrder(left: CourseSkillTreeNode, right: CourseSkillTreeNode) {
  return compareCourseCurriculumContexts(left.primaryCoverage, right.primaryCoverage)
    || left.id.localeCompare(right.id);
}
