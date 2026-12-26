import type { CourseRuntimeData } from "../runtime/courseRuntime";
import type { CourseAuthoringDraftState } from "./courseAuthoringDraft";
import type { MicroLearningPath } from "@/features/learning/micro/microLearning";

export type PersistedCourseAuthoringDraft = {
  state: CourseAuthoringDraftState;
  previewRuntime: CourseRuntimeData;
  revision: number;
  updatedAt: string;
};

export type ClassTextGrant={id:string;expiresAt:string;remaining:number};
export type ClassTextDraft={title:string;points:{id:string;title:string;body:string}[]};
export type ClassTextChange={expectedRevision:number;maintenance:{id:string;point:string;body:string}};
export type CourseAuthoringAccess = {
  maintenance?:ClassTextGrant;draftRevision?:number;
  actor:string; courseId:string; courseRevision:string; canEdit:boolean; canPublish:boolean;
};
export type CourseAuthoringDraftRead = {
  authority?:CourseAuthoringAccess;
  localText?:ClassTextDraft;
  practiceSource?:import("./editionPractice").EditionPractice;
  draft: PersistedCourseAuthoringDraft | null;
  /** Published paths used as the complete base for a course-scoped Micro edit. */
  baseMicroPaths: MicroLearningPath[];
};

/** Server-backed authority for unpublished Course edits. */
export interface CourseAuthoringDraftRepository {
  getDraft(courseId: string): Promise<CourseAuthoringDraftRead>;
  saveDraft(courseId: string, input: Omit<PersistedCourseAuthoringDraft, "updatedAt"> & { expectedRevision: number;practiceMove?:import("./practiceLinks").PracticeMove }): Promise<{ revision: number; updatedAt: string }>;
  saveDraftText(courseId:string,change:ClassTextChange):Promise<{revision:number;updatedAt:string}>;
  publish(courseId: string, expectedRevision: number, readinessDigest?: string, confirmPublicCopies?:boolean): Promise<{ revision: string }>;
}
