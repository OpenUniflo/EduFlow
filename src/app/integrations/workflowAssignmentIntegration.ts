import type { CourseRepository } from "@/features/course/repository/CourseRepository";
import type { JsonValue } from "@/features/workflow/domain/v2/types";

export type WorkflowAssignmentContext = import("@/features/workflow/domain/v2/types").WorkflowLaunchContext;

export function resolveWorkflowAssignmentContext(
  courseRepository: CourseRepository,
  workflowTemplateId: string,
  search: string,
  versioned = false,
): WorkflowAssignmentContext | null {
  const query = new URLSearchParams(search);
  const courseId = query.get("courseId");
  const assignmentId = query.get("assignmentId");
  if (!courseId || !assignmentId) return null;
  const runtime = courseRepository.getCourse(courseId);
  const assignment = runtime?.assignments.find((item) => item.id === assignmentId);
  if (!assignment || assignment.mode !== "workflow" || assignment.workflowTemplateId !== workflowTemplateId) return null;
  if (versioned && !runtime?.revision) return null;
  const actionRunId = query.get("actionRunId");
  const context = {
    courseId, assignmentId, workflowTemplateId,
    ...(versioned ? { courseRevision: runtime?.revision, ...(actionRunId ? { actionRunId } : {}) } : {}),
  };
  return assignment.workflowInput === undefined ? context : { ...context, workflowInput: assignment.workflowInput as JsonValue };
}
