import type { UserAssignmentState, UserCourseState, UserMaterialState } from "@/features/course/types";
import type { LearningProgressRepository, MaterialReadingWrite } from "./LearningProgressRepository";
import { apiRequest } from "@/shared/api/apiClient";
import { localActivity, observedActivity } from "./courseActivity";
import { RecoverableWriteQueue } from "@/shared/api/RecoverableWriteQueue";

import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";

const now = () => new Date().toISOString();

// A material write also activates the course. A membership action alone
// should still accept material updates from the server.
type LocalChange = { readonly material?: symbol; readonly membership?: symbol };
type ActivityResponse = UserCourseState & { revision?: string; activityMatched?: boolean; changed?: boolean };

// Keep the transaction receipt out of persisted course and material states.
async function saveBrowserActivity(userId: string, courseId: string, expected: string, active: boolean,
  reading?: Parameters<typeof localActivity>[5], reviews?: UserCourseState) {
  let activityMatched = false;
  let changed = false;
  const saved = await updateAccountData<Record<string, UserCourseState>>(userId, "learning-progress", states => {
    const previous = states?.[courseId];
    const next = localActivity(previous, userId, courseId, expected, active, reading);
    activityMatched = expected === observedActivity(previous);
    changed = previous?.isActive !== next.isActive;
    if (states && previous && observedActivity(next) === observedActivity(previous)) return states;
    return { ...states, [courseId]: reviews
      ? { ...next, readingResults: reviews.readingResults, assignmentStates: reviews.assignmentStates } : next };
  });
  return { ...saved[courseId], activityVersion: observedActivity(saved[courseId]), activityMatched, changed };
}

export class ApiLearningProgressRepository implements LearningProgressRepository {
  private owner?:string;
  private session=0;
  private browserAccount: string | undefined;
  private readonly states = new Map<string, UserCourseState>();
  private readonly listeners = new Set<() => void>();
  private readonly writes = new RecoverableWriteQueue();
  // Only local edits invalidate fields of an outstanding read. Merely
  // materializing an empty state for a new course is not a write.
  private readonly localChanges = new Map<string, LocalChange>();
  // While saves are queued, keep their last acknowledged position. A
  // rejected save must not leave the course joined in the browser either.
  private readonly pendingReadings = new Map<string, { confirmed: UserCourseState }>();

  private readonly activities = new Map<string, { observed: string; current: string; pending: number; visit?: MaterialReadingWrite["visit"] }>();

  // Capture the original version at the gesture. Only success in this same
  // queue may advance it. Refreshes and other tabs do not rebase pending work.
  private queueActivity(courseId: string, observed: string, visit?: MaterialReadingWrite["visit"]) {
    const previous = this.activities.get(courseId);
    const activity = previous && (!visit || previous.visit === visit) && [previous.observed, previous.current].includes(observed)
      ? previous : { observed, current: observed, pending: 0, visit };
    activity.pending++;
    this.activities.set(courseId, activity);
    return {
      get current() { return activity.current; },
      acknowledge(receipt: ActivityResponse) {
        // An equivalent replay can read another tab's more recent state,
        // but cannot advance the precondition of this visit or its queue.
        if (receipt.activityMatched !== true || !receipt.activityVersion) return;
        if (visit && (visit.activityVersion === observed || visit.activityVersion === activity.current))
          visit.activityVersion = receipt.activityVersion;
        activity.current = receipt.activityVersion;
      },
      release: () => {
        if (--activity.pending === 0 && this.activities.get(courseId) === activity) this.activities.delete(courseId);
      },
    };
  }

  async prepareRefresh() {
    const before = new Map(this.localChanges);
    // Wait for previously queued writes without consuming their flush errors.
    await this.writes.run(async () => undefined);
    return before;
  }

  async hydrateBrowserAccount(userId: string, courseIds: string[], current?: () => boolean) {
    if(this.owner!==userId) this.resetAuthenticatedState();
    this.owner=userId;
    const session=this.session;
    this.browserAccount = userId;
    const before = await this.prepareRefresh();
    if (this.session!==session || this.browserAccount!==userId) return;
    const saved = await readAccountData<Record<string, UserCourseState>>(userId, "learning-progress");
    if (this.session!==session || this.browserAccount!==userId || current && !current()) return;
    const rows = Object.values(saved ?? {});
    this.hydrate(userId, courseIds, rows, before);
    return rows;
  }

  mergeBrowserReviews(userId: string, reviews: Record<string, Record<string, UserAssignmentState>>,readings?:Record<string,UserCourseState["readingResults"]>) {
    if (this.browserAccount !== userId) return;
    this.states.forEach((state, courseId) => {
      this.states.set(courseId, { ...state, readingResults:readings?.[courseId], assignmentStates: reviews[courseId] ?? {} });
    });
    this.emit();
  }

  hydrate(userId: string, courseIds: string[], states: UserCourseState[], before?: ReadonlyMap<string, LocalChange>) {
    if(this.owner && this.owner!==userId) this.resetAuthenticatedState();
    this.owner=userId;
    const incoming = new Map(states.filter(state => state.userId === userId).map(state => [state.courseId,state]));
    const previous = new Map(this.states);
    this.states.clear();
    for (const courseId of courseIds) {
      const row = incoming.get(courseId);
      const state: UserCourseState = row ? { ...row, activityVersion: observedActivity(row) } : {
        userId, courseId, isActive: false, activityVersion: "none", assignmentStates: {}, materialStates: {}, updatedAt: now()
      };
      const local = previous.get(courseId);
      if (this.browserAccount === userId && local?.userId === userId) {
        // Re-reading local activity cannot replace the server's reviews.
        state.assignmentStates = local.assignmentStates;
        state.readingResults = local.readingResults;
      }
      const change = this.localChanges.get(courseId);
      if (before && local?.userId === userId && before.get(courseId) !== change) {
        // Membership and material edits are local. Reviews and verified reading
        // results always come from the server response.
        const material = before.get(courseId)?.material !== change?.material
          ? { recentLessonId: local.recentLessonId, materialStates: local.materialStates } : {};
        this.states.set(courseId, structuredClone({ ...state, ...material,
          isActive: local.isActive, updatedAt: local.updatedAt, activityVersion: local.activityVersion }));
      } else {
        this.states.set(courseId, structuredClone(state));
      }
    }
    this.emit();
  }

  getCourseState(userId: string, courseId: string) {
    const existing = this.states.get(courseId);
    if (existing?.userId===userId) return existing;
    const initial: UserCourseState = { userId, courseId, isActive: false, activityVersion: "none", assignmentStates: {}, materialStates: {}, updatedAt: now() };
    if(!this.owner || this.owner===userId) this.states.set(courseId, initial);
    return initial;
  }

  async activateCourse(courseId: string, expectedUserId?: string) {
    if (expectedUserId !== undefined && expectedUserId !== this.owner) throw new Error("账号已切换，请重新打开课程。");
    return this.setMembership(courseId, "activate-course");
  }

  async deactivateCourse(courseId: string) {
    return this.setMembership(courseId, "deactivate-course");
  }

  updateMaterialState(userId: string, courseId: string, materialId: string, update: Partial<UserMaterialState>) {
    this.updateMaterialReadingState(userId, courseId, undefined, materialId, update);
  }

  updateMaterialReadingState(userId: string, courseId: string, lessonId: string | undefined, materialId: string, update: Partial<UserMaterialState>, write?: MaterialReadingWrite) {
    if (this.owner ? userId !== this.owner : this.session > 0) return;
    this.owner = userId;
    const current = this.getCourseState(userId, courseId);
    const activity = this.queueActivity(courseId, write?.visit?.activityVersion ?? observedActivity(current), write?.visit);
    const updatedAt = now();
    const patch = structuredClone({ ...update, materialId, updatedAt: update.updatedAt ?? updatedAt });
    const apply = (base: UserCourseState): UserCourseState => ({
      ...base, isActive: true, updatedAt, ...(lessonId ? { recentLessonId: lessonId } : {}),
      materialStates: { ...base.materialStates, [materialId]: { ...base.materialStates[materialId], ...patch } },
    });
    const pending = this.pendingReadings.get(courseId) ?? { confirmed: current };
    this.pendingReadings.set(courseId, pending);
    const version = Symbol();
    this.localChanges.set(courseId, { material: version });
    this.states.set(courseId, apply(current));
    const owner = this.browserAccount;
    const session = this.session;
    this.writes.enqueue(async () => {
      let failure: unknown;
      try {
        if (owner) {
          const receipt = await saveBrowserActivity(owner, courseId, activity.current, true,
            { lessonId, patch, total: write?.visit?.segmentCount });
          activity.acknowledge(receipt);
          const { activityMatched: _matched, changed: _changed, ...state } = receipt;
          pending.confirmed = state;
        } else {
          const { state } = await apiRequest<{state: ActivityResponse}>("/api/progress", {
            method: "PUT", body: JSON.stringify({
              userId, courseId, revision: write?.revision, activityVersion: activity.current, isActive: true, recentLessonId: lessonId,
              assignmentStates: {}, materialStates: { [materialId]: patch },
            }),
          });
          const material = state?.materialStates?.[materialId];
          if (state?.userId !== userId || state.courseId !== courseId || material?.materialId !== materialId ||
              (write && state.revision !== write.revision)) throw new Error("阅读位置未确认，请重新打开课程。");
          activity.acknowledge(state);
          pending.confirmed = {
            ...pending.confirmed, activityVersion: state.activityVersion, isActive: state.isActive, updatedAt: state.updatedAt, recentLessonId: state.recentLessonId,
            materialStates: { ...pending.confirmed.materialStates, [materialId]: material },
          };
        }
      } catch (error) {
        failure = error;
        throw error;
      } finally {
        activity.release();
        if (session === this.session && this.owner === userId && this.localChanges.get(courseId)?.material === version) {
          this.pendingReadings.delete(courseId);
          const latest = this.states.get(courseId);
          const {isActive, updatedAt, recentLessonId, materialStates, activityVersion} = pending.confirmed;
          if (latest) this.states.set(courseId, { ...latest, isActive, updatedAt, recentLessonId, materialStates, activityVersion });
          this.emit();
          write?.report(failure);
        }
      }
    });
    this.emit();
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
    this.localChanges.clear();
    this.pendingReadings.clear();
    this.activities.clear();
    this.states.clear();
    this.emit();
  }

  private async setMembership(courseId: string, action: "activate-course" | "deactivate-course") {
    const session = this.session;
    const version = this.localChanges.get(courseId)?.material;
    const browser = this.browserAccount;
    const userId = this.owner;
    const activity = this.queueActivity(courseId, observedActivity(this.states.get(courseId)));
    const receipt = await this.writes.run(async () => {
      const result = browser
        ? await saveBrowserActivity(browser, courseId, activity.current, action === "activate-course", undefined,
          this.getCourseState(browser, courseId))
        : (await apiRequest<{ state: ActivityResponse }>("/api/progress", {
          method: "POST", body: JSON.stringify({ action, courseId, expectedUserId: userId, activityVersion: activity.current }),
        })).state;
      if (result?.userId === userId && result.courseId === courseId) activity.acknowledge(result);
      return result;
    }).finally(activity.release);
    if (!receipt || this.session !== session || (this.owner && receipt.userId !== this.owner))
      throw new Error("账号已切换，请重新打开课程。");
    if (receipt.courseId !== courseId) throw new Error("课程与请求不匹配，请重新打开课程。");
    const { activityMatched, changed, ...state } = receipt;
    const pending = this.pendingReadings.get(courseId);
    if (pending) pending.confirmed = { ...pending.confirmed, isActive: state.isActive, updatedAt: state.updatedAt, activityVersion: state.activityVersion };
    const current = this.states.get(courseId);
    if (current && this.localChanges.get(courseId)?.material !== version)
      return { ...structuredClone(current), activityVersion: state.activityVersion, activityMatched, changed };
    const merged = {
      ...current, ...state,
      assignmentStates: current?.assignmentStates ?? state.assignmentStates,
      materialStates: current?.materialStates ?? state.materialStates,
    };
    this.localChanges.set(courseId, { material: version, membership: Symbol() });
    this.states.set(courseId, structuredClone(merged));
    this.emit();
    return { ...merged, activityMatched, changed };
  }

  private emit() {
    this.listeners.forEach((listener) => listener());
  }
}
