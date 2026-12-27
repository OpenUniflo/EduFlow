import type { CourseLifecycle } from "@/features/course/types";

export function readingFailure(error: unknown, action: "open" | "read") {
  if (error instanceof Error && "code" in error) {
    if (error.code === "course_activity_changed")
      return { message: error.message, retry: false, conflict: action === "read" };
    if (error.code === "course_activity_pending")
      return { message: error.message, retry: true };
    if (["reading_edition_changed", "invalid_material_progress", "progress_owner_changed",
      "published_course_not_found", "material_learning_unavailable", "invalid_progress"].includes(String(error.code)))
      return { message: error.message, retry: false };
  }
  return {
    message: action === "read" ? "未确认阅读进度。请检查网络后重试。" : "未能开始阅读，请刷新课程后重试。",
    retry: true,
  };
}

export function canPersistReading(lifecycle: CourseLifecycle | undefined, mode: "learn" | "design", draft: boolean, materialId: string) {
  return (lifecycle ?? "published") === "published" && mode === "learn" && !draft && !materialId.startsWith("draft-material-");
}

export function scheduleReadingSave(save: () => void, delay: number) {
  const pending = setTimeout(save, delay);
  return () => clearTimeout(pending);
}
