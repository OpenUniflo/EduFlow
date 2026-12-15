import type { CourseLifecycle } from "@/features/course/types";

export function canPersistReading(lifecycle: CourseLifecycle | undefined, mode: "learn" | "design", draft: boolean, materialId: string) {
  return (lifecycle ?? "published") === "published" && mode === "learn" && !draft && !materialId.startsWith("draft-material-");
}

export function scheduleReadingSave(save: () => void, delay: number) {
  const pending = setTimeout(save, delay);
  return () => clearTimeout(pending);
}
