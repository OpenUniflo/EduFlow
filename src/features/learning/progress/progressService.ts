import { useSyncExternalStore } from "react";
import type { UserAssignmentState, UserCourseState, UserMaterialState, WorkflowLaunchContext } from "@/features/course/types";
import { applicationServices } from "@/app/services/applicationServices";

const learningProgressRepository = applicationServices.learningProgressRepository;

export function getUserCourseState(userId: string, courseId: string) {
  return learningProgressRepository.getCourseState(userId, courseId);
}

export function useUserCourseState(userId: string, courseId: string): UserCourseState {
  return useSyncExternalStore(
    (listener) => learningProgressRepository.subscribe(listener),
    () => learningProgressRepository.getCourseState(userId, courseId),
    () => learningProgressRepository.getCourseState(userId, courseId)
  );
}

export function useOptionalUserCourseState(userId: string | undefined, courseId: string): UserCourseState | undefined {
  return useSyncExternalStore(
    (listener) => userId ? learningProgressRepository.subscribe(listener) : () => undefined,
    () => userId ? learningProgressRepository.getCourseState(userId, courseId) : undefined,
    () => userId ? learningProgressRepository.getCourseState(userId, courseId) : undefined
  );
}

export function updateAssignmentState(userId: string, courseId: string, assignmentId: string, state: UserAssignmentState) {
  learningProgressRepository.updateAssignmentState(userId, courseId, assignmentId, state);
}

export function completeAssignment(context: Pick<WorkflowLaunchContext, "courseId" | "assignmentId"> & { userId: string }) {
  updateAssignmentState(context.userId, context.courseId, context.assignmentId, { assignmentId: context.assignmentId, status: "completed", progress: 100 });
}

export function updateMaterialState(userId: string, courseId: string, materialId: string, state: Partial<UserMaterialState>) {
  learningProgressRepository.updateMaterialState(userId, courseId, materialId, state);
}

export function updateMaterialReadingState(userId: string, courseId: string, lessonId: string | undefined, materialId: string, state: Partial<UserMaterialState>) {
  learningProgressRepository.updateMaterialReadingState(userId, courseId, lessonId, materialId, state);
}

export function workflowLaunchUrl(context: WorkflowLaunchContext, actionRunId?: string) {
  const query = new URLSearchParams({ courseId: context.courseId, assignmentId: context.assignmentId });
  if (actionRunId) query.set("actionRunId", actionRunId);
  return `/works/${context.workflowTemplateId}?${query.toString()}`;
}

export function workflowAssignmentUrl(context: Pick<WorkflowLaunchContext, "courseId" | "assignmentId">, actionRunId?: string | null, workflowRunId?: string) {
  const query = new URLSearchParams();
  if (actionRunId) query.set("actionRunId", actionRunId);
  if (workflowRunId) query.set("workflowRun", workflowRunId);
  const path = `/courses/${encodeURIComponent(context.courseId)}/assignments/${encodeURIComponent(context.assignmentId)}`;
  return query.size ? `${path}?${query}` : path;
}

export function workflowLaunchContextFromLocation(workflowTemplateId: string, search: string): WorkflowLaunchContext | null {
  const query = new URLSearchParams(search);
  const courseId = query.get("courseId");
  const assignmentId = query.get("assignmentId");
  return courseId && assignmentId ? { courseId, assignmentId, workflowTemplateId } : null;
}
