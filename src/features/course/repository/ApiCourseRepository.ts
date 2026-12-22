import type { CourseLifecycle } from "../types";
import type { CourseRepository } from "./CourseRepository";
import { validateCourseIntegrity, validateCourseRuntime, type CourseRuntimeData } from "../runtime/courseRuntime";
import { globalKnowledgeAccess, userKnowledgeAccess, type KnowledgeRepository } from "@/features/knowledge/repository/KnowledgeRepository";
import { apiRequest } from "@/shared/api/apiClient";

export class ApiCourseRepository implements CourseRepository {
  catalogSource?: "api" | "snapshot";
  private generation=0;
  resetAuthenticatedState(){
    this.generation++;
    this.runtimes=[];
    this.catalogSource=undefined;
  }

  private runtimes: CourseRuntimeData[] = [];

  constructor(private readonly knowledgeRepository: KnowledgeRepository) {}

  async hydrate(userId?: string, snapshot?: { courses: CourseRuntimeData[] }) {
    const generation=++this.generation;
    const result = snapshot ?? await apiRequest<{ courses: CourseRuntimeData[] }>("/api/courses");
    if(generation!==this.generation) return;
    const access = userId ? userKnowledgeAccess(userId) : globalKnowledgeAccess;
    result.courses.forEach((runtime) => (runtime.course.lifecycle === "draft" || runtime.course.classScoped && runtime.course.lifecycle === "archived")
      ? validateCourseIntegrity(runtime, this.knowledgeRepository, access)
      : validateCourseRuntime(runtime, this.knowledgeRepository, access));
    this.runtimes = result.courses;
    this.catalogSource = snapshot ? "snapshot" : "api";
  }

  listCourseRuntimes() {
    return this.runtimes;
  }

  getCourse(courseId: string) {
    return this.runtimes.find((runtime) => runtime.course.id === courseId) ?? null;
  }

  updateLifecycle(courseId: string, lifecycle: CourseLifecycle) {
    const current = this.runtimes.find((runtime) => runtime.course.id === courseId);
    if (!current) return false;
    this.runtimes = this.runtimes.map((runtime) => runtime.course.id === courseId
      ? { ...runtime, course: { ...runtime.course, lifecycle } }
      : runtime);
    return true;
  }
}
