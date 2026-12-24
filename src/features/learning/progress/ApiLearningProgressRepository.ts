import type { UserAssignmentState, UserCourseState, UserMaterialState } from "@/features/course/types";
import type { LearningProgressRepository } from "./LearningProgressRepository";
import { apiRequest } from "@/shared/api/apiClient";
import { RecoverableWriteQueue } from "@/shared/api/RecoverableWriteQueue";

import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";

const now = () => new Date().toISOString();

export class ApiLearningProgressRepository implements LearningProgressRepository {
  private owner?:string;
  private session=0;
  private browserAccount: string | undefined;
  private readonly states = new Map<string, UserCourseState>();
  private readonly listeners = new Set<() => void>();
  private readonly writes = new RecoverableWriteQueue();
  // A delayed membership response must not replace newer, optimistic learning.
  private readonly progressVersion = new Map<string, number>();

  async hydrateBrowserAccount(userId: string, courseIds: string[]) {
    if(this.owner!==userId) this.resetAuthenticatedState();
    this.owner=userId;
    const session=this.session;
    this.browserAccount = userId;
    const saved = await readAccountData<Record<string, UserCourseState>>(userId, "learning-progress");
    if (this.session===session && this.browserAccount === userId) this.hydrate(userId, courseIds, Object.values(saved ?? {}));
  }

  mergeBrowserReviews(userId: string, reviews: Record<string, Record<string, UserAssignmentState>>,readings?:Record<string,UserCourseState["readingResults"]>) {
    if (this.browserAccount !== userId) return;
    this.states.forEach((state, courseId) => {
      this.states.set(courseId, { ...state, readingResults:readings?.[courseId], assignmentStates: reviews[courseId] ?? {} });
    });
    this.emit();
  }

  hydrate(userId: string, courseIds: string[], states: UserCourseState[]) {
    if(this.owner && this.owner!==userId) this.resetAuthenticatedState();
    this.owner=userId;
    this.states.clear();
    courseIds.forEach((courseId) => this.states.set(courseId, structuredClone(states.find((state) => state.courseId === courseId && state.userId===userId) ?? {
      userId, courseId, isActive: false, assignmentStates: {}, materialStates: {}, updatedAt: now()
    })));
    this.emit();
  }

  getCourseState(userId: string, courseId: string) {
    const existing = this.states.get(courseId);
    if (existing?.userId===userId) return existing;
    const initial: UserCourseState = { userId, courseId, isActive: false, assignmentStates: {}, materialStates: {}, updatedAt: now() };
    if(!this.owner || this.owner===userId) this.states.set(courseId, initial);
    return initial;
  }

  async activateCourse(courseId: string) {
    return this.setMembership(courseId, "activate-course");
  }

  async deactivateCourse(courseId: string) {
    return this.setMembership(courseId, "deactivate-course");
  }

  updateAssignmentState(userId: string, courseId: string, assignmentId: string, assignment: UserAssignmentState) {
    const current = this.getCourseState(userId, courseId);
    const updatedAt = assignment.updatedAt ?? now();
    this.persist({ ...current, assignmentStates: { ...current.assignmentStates, [assignmentId]: { ...assignment, assignmentId, updatedAt } }, updatedAt });
  }

  updateMaterialState(userId: string, courseId: string, materialId: string, update: Partial<UserMaterialState>) {
    const current = this.getCourseState(userId, courseId);
    const previous = current.materialStates[materialId] ?? { materialId, updatedAt: now() };
    this.persist({ ...current, materialStates: { ...current.materialStates, [materialId]: { ...previous, ...update, materialId, updatedAt: update.updatedAt ?? now() } }, updatedAt: now() });
  }

  updateMaterialReadingState(userId: string, courseId: string, lessonId: string | undefined, materialId: string, update: Partial<UserMaterialState>) {
    const current = this.getCourseState(userId, courseId);
    const previous = current.materialStates[materialId] ?? { materialId, updatedAt: now() };
    this.persist({ ...current, ...(lessonId ? { recentLessonId: lessonId } : {}), materialStates: { ...current.materialStates, [materialId]: { ...previous, ...update, materialId, updatedAt: update.updatedAt ?? now() } }, updatedAt: now() });
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  flush() {
    return this.writes.flush();
  }

  resetAuthenticatedState() {
    this.owner=undefined;
    this.session++;
    this.browserAccount = undefined;
    this.writes.cancel();
    this.progressVersion.clear();
    this.states.clear();
    this.emit();
  }

  private persist(state: UserCourseState) {
    if(this.owner && state.userId!==this.owner) return;
    if(!this.owner && this.session>0) return;
    this.owner=state.userId;
    this.progressVersion.set(state.courseId, (this.progressVersion.get(state.courseId) ?? 0) + 1);
    const activeState = { ...state, isActive: true };
    this.states.set(state.courseId, structuredClone(activeState));
    const owner = this.browserAccount;
    this.writes.enqueue(() => owner
      ? updateAccountData<Record<string, UserCourseState>>(owner, "learning-progress", (states) => ({
          ...states, [state.courseId]: {
            ...activeState,
            assignmentStates: { ...states?.[state.courseId]?.assignmentStates, ...activeState.assignmentStates },
            materialStates: { ...states?.[state.courseId]?.materialStates, ...activeState.materialStates },
          },
        }))
      : apiRequest("/api/progress", { method: "PUT", body: JSON.stringify(activeState) }));
    this.emit();
  }

  private async setMembership(courseId: string, action: "activate-course" | "deactivate-course") {
    const session = this.session;
    const version = this.progressVersion.get(courseId);
    const browser = this.browserAccount;
    const userId = this.owner;
    const state = await this.writes.run(async () => {
      if (browser) {
        const current = this.getCourseState(browser, courseId);
        const updated = await updateAccountData<Record<string, UserCourseState>>(browser, "learning-progress", (states) => ({
          ...states,
          [courseId]: {
            ...(states?.[courseId] ?? current),
            readingResults: current.readingResults,
            assignmentStates: current.assignmentStates,
            isActive: action === "activate-course",
            updatedAt: now(),
          },
        }));
        return updated[courseId];
      }
      const result = await apiRequest<{ state: UserCourseState }>("/api/progress", {
        method: "POST", body: JSON.stringify({ action, courseId, expectedUserId: userId }),
      });
      return result.state;
    });
    if (!state || this.session !== session || (this.owner && state.userId !== this.owner))
      throw new Error("账号已切换，请重新打开课程。");
    if (state.courseId !== courseId) throw new Error("课程与请求不匹配，请重新打开课程。");
    const current = this.states.get(courseId);
    if (current && this.progressVersion.get(courseId) !== version) return structuredClone(current);
    const merged = {
      ...current, ...state,
      assignmentStates: current?.assignmentStates ?? state.assignmentStates,
      materialStates: current?.materialStates ?? state.materialStates,
    };
    this.states.set(courseId, structuredClone(merged));
    this.emit();
    return merged;
  }

  private emit() {
    this.listeners.forEach((listener) => listener());
  }
}
