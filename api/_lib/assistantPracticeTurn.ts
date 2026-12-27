import type { AssistantContextSnapshot } from "../../src/features/assistant/assistantContract.js";
import { ApiError } from "./http.js";
import { planCPreview } from "./planCPreview.js";
import { checkDisplayedPractice, requirePracticeRevision } from "./practiceStart.js";

/** One turn shares a course edition across reads, card nominations and the
 * ordinary practice command. The selection is a restriction, never a grant. */
export class AssistantPracticeTurn {
  private readonly editions = new Map<string, string>();
  readonly selected?: { courseId:string; assignmentId:string };

  constructor(context: AssistantContextSnapshot) {
    if (!planCPreview() || context.classEntryId || context.attemptId || context.actionRunId) return;
    if (context.courseId && context.assignmentId) {
      this.selected = {courseId:context.courseId,assignmentId:context.assignmentId};
      this.editions.set(context.courseId,context.revision ?? "");
    }
  }

  expected(courseId:string,assignmentId:string) {
    if (this.selected && (this.selected.courseId !== courseId || this.selected.assignmentId !== assignmentId))
      throw new ApiError(409,"practice_terms_changed","所选任务不一致，请重新打开需要操作的任务。");
    return this.editions.get(courseId);
  }

  observe(courseId:string,revision:unknown,assignmentId?:string) {
    if (!planCPreview()) return;
    const expected=assignmentId ? this.expected(courseId,assignmentId) : this.editions.get(courseId);
    const authorized=requirePracticeRevision(revision);
    if (expected !== undefined) checkDisplayedPractice(expected, authorized);
    else this.editions.set(courseId,authorized);
  }
}
