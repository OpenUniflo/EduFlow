import type { UserCourseState, UserMaterialState } from "@/features/course/types";

export type UserCourseStateFactory = (userId: string, courseId: string) => UserCourseState;

export type MaterialReadingWrite = {
  revision: string;
  // A single reader keeps the last version confirmed by its own saves.
  visit?: { activityVersion: string; segmentCount: number };
  report(error?: unknown): void;
};

export interface LearningProgressRepository {
  getCourseState(userId: string, courseId: string): UserCourseState;
  activateCourse(courseId: string, expectedUserId?: string): Promise<UserCourseState & { activityMatched?: boolean }>;
  deactivateCourse(courseId: string): Promise<UserCourseState>;
  updateMaterialState(userId: string, courseId: string, materialId: string, state: Partial<UserMaterialState>): void;
  updateMaterialReadingState(userId: string, courseId: string, lessonId: string | undefined, materialId: string, state: Partial<UserMaterialState>, write?: MaterialReadingWrite): void;
  subscribe(listener: () => void): () => void;
}
