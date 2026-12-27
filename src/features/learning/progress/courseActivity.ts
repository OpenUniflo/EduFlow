import type { UserCourseState, UserMaterialState } from "@/features/course/types";

export function observedActivity(row: UserCourseState | undefined) {
  return row ? row.activityVersion ?? "initial" : "none";
}

export function activityConflict() {
  return Object.assign(new Error("选课或阅读进度已变化，请刷新课程后重新确认。"),
    { code: "course_activity_changed" });
}

// Compare with the durable row inside the same account-store transaction.
// Placeholders and optimistic fields are never used as storage evidence.
export function localActivity(row: UserCourseState | undefined, userId: string, courseId: string,
  expected: string, active: boolean, reading?: { lessonId?: string; patch: UserMaterialState; total?: number }) {
  if (row && (row.userId !== userId || row.courseId !== courseId)) throw activityConflict();
  const actual = observedActivity(row);
  const previous = reading && row?.materialStates[reading.patch.materialId];
  const viewed = new Set(previous?.viewedSegmentIds ?? []);
  const before = viewed.size;
  for (const id of reading?.patch.viewedSegmentIds ?? []) viewed.add(id);
  const lesson = reading?.lessonId ?? row?.recentLessonId;
  if (row && row.isActive === active && lesson === row.recentLessonId &&
      (!reading || previous && viewed.size === before && previous.recentSegmentId === reading.patch.recentSegmentId))
    return { ...row, activityVersion: actual };
  if (expected !== actual || !row && !active) throw activityConflict();

  const updatedAt = new Date().toISOString();
  const result: UserCourseState = { userId, courseId, assignmentStates: {}, ...row,
    materialStates: { ...row?.materialStates }, recentLessonId: lesson, updatedAt,
    isActive: active, activityVersion: crypto.randomUUID() };
  if (reading) {
    const count = new Set([...viewed, ...(previous?.completedSegmentIds ?? [])]).size;
    result.materialStates[reading.patch.materialId] = { ...previous, ...reading.patch, updatedAt,
      viewedSegmentIds: [...viewed],
      progress: reading.total ? Math.round(100 * count / reading.total) : reading.patch.progress };
  }
  return result;
}
