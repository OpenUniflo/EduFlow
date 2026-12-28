import { apiRequest, rethrowCommandFailure } from "@/shared/api/apiClient";
import type { ClassTextChange, CourseAuthoringDraftRead, CourseAuthoringDraftRepository, PersistedCourseAuthoringDraft } from "./CourseAuthoringDraftRepository";

export class ApiCourseAuthoringDraftRepository implements CourseAuthoringDraftRepository {
  async getDraft(courseId: string) {
    return apiRequest<CourseAuthoringDraftRead>(`/api/course-authoring?courseId=${encodeURIComponent(courseId)}`);
  }
  async saveDraft(courseId: string, input: ClassTextChange | (Omit<PersistedCourseAuthoringDraft, "updatedAt"> & { expectedRevision: number })) {
    return apiRequest<{ revision: number; updatedAt: string }>(`/api/course-authoring?courseId=${encodeURIComponent(courseId)}`, { method: "PUT", body: JSON.stringify(input) }).catch(rethrowCommandFailure);
  }
  saveDraftText(courseId:string,change:ClassTextChange){return this.saveDraft(courseId,change);}
  async publish(courseId: string, expectedRevision: number, readinessDigest?: string, confirmPublicCopies?:boolean) {
    return apiRequest<{ revision: string }>(`/api/course-authoring?courseId=${encodeURIComponent(courseId)}`, { method: "POST", body: JSON.stringify({ expectedRevision, readinessDigest, confirmPublicCopies }) });
  }
}
