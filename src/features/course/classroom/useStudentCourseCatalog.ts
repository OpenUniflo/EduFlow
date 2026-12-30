import type { ClassPointSummary, CourseAccess } from "./courseRelease";
import { useMemo } from "react";
import type { MockSession } from "@/features/auth/types";
import { useClassData } from "./client";
import { groupStudentDeliveries, type StudentCourseGroup } from "./courseCatalog";
import type { StudentDelivery } from "./model";

export type ClassCourseCount = {sections?:import("./coursePlacements").PointSection[];points?:ClassPointSummary;tasks?:{id:string;required?:boolean;completionCriterion?:"submitted"|"accepted"}[];classId: string; courseId: string; revision: number; chapterCount: number; knowledgeCount: number; learnedCount: number};

const noDeliveries: StudentDelivery[] = [];
const noCounts: ClassCourseCount[] = [];

export function useStudentCourseCatalog(session: MockSession | null, enabled = true): {
  groups: StudentCourseGroup[];
  deliveries: StudentDelivery[];
  counts: ClassCourseCount[];
  loading?: boolean;
  error?: string;
} {
  const active = Boolean(session && enabled);
  const result = useClassData<{ deliveries: StudentDelivery[]; access?: CourseAccess[]; counts?: ClassCourseCount[] }>(
    "mine",
    {catalog: "1"},
    0,
    active,
    session?.userId ?? ""
  );
  const deliveries = result.data?.deliveries ?? noDeliveries;
  const groups = useMemo(() => groupStudentDeliveries(deliveries, result.data?.access), [deliveries, result.data?.access]);
  return { groups, deliveries, counts: result.data?.counts ?? noCounts, error: result.error,
    loading: active && !result.data && !result.error };
}
