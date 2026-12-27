import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applicationServices, hydrateApplicationServices, refreshCourseActivity, refreshLearnerState, resetAuthenticatedApplicationServices } from "./applicationServices";
import type { ApiLearningProgressRepository } from "@/features/learning/progress/ApiLearningProgressRepository";
import type { CourseRuntimeData } from "@/features/course/runtime/courseRuntime";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/apiClient", async importOriginal => ({
  ...await importOriginal<typeof import("@/shared/api/apiClient")>(), apiRequest: request,
}));
vi.mock("@/shared/browser/release", async importOriginal => ({
  ...await importOriginal<typeof import("@/shared/browser/release")>(), browserFirstRelease: false,
}));

function progress(status: string) {
  return { userKnowledge: [{ nodeId: "point", status }], courseStates: [{
    userId: "learner", courseId: "course", isActive: false, updatedAt: "2026-01-01T00:00:00Z",
    assignmentStates: status === "mastered" ? { work: { assignmentId: "work", status: "accepted" } } : {},
    materialStates: status === "mastered" ? { article: { materialId: "article", progress: 35 } } : {},
  }] };
}
function delayedRead() {
  let finish!: (state: ReturnType<typeof progress>) => void;
  let started!: () => void;
  const pending = new Promise<ReturnType<typeof progress>>(resolve => { finish = resolve; });
  const ready = new Promise<void>(resolve => { started = resolve; });
  request.mockImplementationOnce(() => { started(); return pending; });
  return { ready, finish };
}

describe("Authenticated learner refresh", () => {
  const { userKnowledgeRepository: knowledge, learningProgressRepository: courses } = applicationServices;
  beforeEach(async () => {
    request.mockReset().mockImplementation(async (url: string) => {
      if (url === "/api/knowledge") return { graph: {nodes:[],edges:[],revisions:[]},
        governance: {domains:[],assignments:[],candidates:[],proposals:[],revision:0},
        profile: { displayName: "Test", role: "student", capabilities: [] } };
      if (url === "/api/courses") return { courses: [] };
      if (url === "/api/micro") return { paths: [], pathProgress: [], unitProgress: [] };
      if (url === "/api/progress") return progress("explore");
      throw Error("Unexpected request " + url);
    });
    vi.spyOn(applicationServices.courseRepository, "listCourseRuntimes")
      .mockReturnValue([{course:{id:"course"}} as CourseRuntimeData]);
    await hydrateApplicationServices("learner");
  });
  afterEach(() => {
    resetAuthenticatedApplicationServices();
    vi.restoreAllMocks();
  });

  it("keeps the newest same-account refresh when the older request resolves last", async () => {
    const pending = delayedRead();
    const older = refreshLearnerState("learner");
    await pending.ready;
    request.mockResolvedValueOnce(progress("mastered"));
    await refreshLearnerState("learner");
    pending.finish(progress("learning"));
    await older;
    expect(knowledge.getUserKnowledge("learner")).toEqual(progress("mastered").userKnowledge);
  });

  it("ignores a pending refresh after a new login by the same learner", async () => {
    const pending = delayedRead();
    const older = refreshLearnerState("learner");
    await pending.ready;
    resetAuthenticatedApplicationServices();
    await hydrateApplicationServices("learner");
    pending.finish(progress("learning"));
    await older;
    expect(knowledge.getUserKnowledge("learner")).toEqual(progress("explore").userKnowledge);
  });

  it("does not erase a later material write with an older server snapshot", async () => {
    const pending = delayedRead();
    const older = refreshLearnerState("learner");
    await pending.ready;
    request.mockResolvedValueOnce({ state: { ...progress("learning").courseStates[0], isActive: true,
      activityVersion:"after-reading", materialStates:{article:{materialId:"article",progress:45}} } });
    courses.updateMaterialState("learner","course","article",{progress:45});
    await (courses as ApiLearningProgressRepository).flush();
    pending.finish(progress("mastered"));
    await older;
    expect(courses.getCourseState("learner","course")).toMatchObject({
      isActive: true, activityVersion:"after-reading", materialStates: { article: { progress: 45 } },
      assignmentStates: { work: { status: "accepted" } }
    });
    expect(knowledge.getUserKnowledge("learner")).toEqual(progress("mastered").userKnowledge);
  });

  it("keeps a course activation completed during a refresh", async () => {
    const pending = delayedRead();
    const older = refreshLearnerState("learner");
    await pending.ready;
    request.mockResolvedValueOnce({ state: { ...progress("learning").courseStates[0], isActive: true, activityVersion:"after-joining" } });
    await courses.activateCourse("course");
    pending.finish(progress("mastered"));
    await older;
    expect(courses.getCourseState("learner","course")).toMatchObject({
      isActive: true, activityVersion:"after-joining", materialStates: { article: { progress: 35 } }, assignmentStates: { work: { status: "accepted" } }
    });

    const target = { courseId: "course", activityVersion: "after-joining", activityMatched: true };
    const active = progress("mastered");
    Object.assign(active.courseStates[0], { activityVersion: target.activityVersion, isActive: true });
    request.mockResolvedValueOnce(active);
    await expect(refreshCourseActivity("learner", { ...target, activityMatched: false }))
      .rejects.toMatchObject({ code: "course_activity_changed" });
    const confirmation = delayedRead();
    const late = refreshCourseActivity("learner", target);
    await confirmation.ready;
    request.mockResolvedValueOnce(active);
    await refreshCourseActivity("learner", target);
    confirmation.finish(active);
    await expect(late).rejects.toMatchObject({ code: "course_activity_changed" });

    request.mockResolvedValueOnce(progress("mastered"));
    await expect(refreshCourseActivity("learner", target)).rejects.toMatchObject({ code: "course_activity_changed" });
    expect(courses.getCourseState("learner", "course").isActive).toBe(false);
  });
});
