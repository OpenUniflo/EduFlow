import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiLearningProgressRepository } from "./ApiLearningProgressRepository";

const apiRequestMock = vi.hoisted(() => vi.fn());

vi.mock("@/shared/api/apiClient", () => ({ apiRequest: apiRequestMock }));

function readPages(count: number) {
  const viewedSegmentIds = Array.from({ length: count }, (_, index) => "page-" + (index + 1));
  return { progress: count * 10, viewedSegmentIds, recentSegmentId: viewedSegmentIds[count - 1] };
}

function acknowledgedReading(_url: string, request: { body: string }) {
  const { userId, courseId, recentLessonId, materialStates } = JSON.parse(request.body);
  const materialId = Object.keys(materialStates)[0];
  const { recentSegmentId, viewedSegmentIds } = materialStates[materialId];
  const updatedAt = "2026-12-01T00:00:00.000Z";
  return { state: { userId, courseId, activityVersion: "saved-" + materialId, activityMatched: true,
    changed: false, revision: "v1", recentLessonId, isActive: true,
    materialStates: { [materialId]: { materialId, recentSegmentId, viewedSegmentIds, completedSegmentIds: [],
      progress: viewedSegmentIds.length * 10, updatedAt } }, assignmentStates: {}, updatedAt } };
}

describe("ApiLearningProgressRepository write queue", () => {
  beforeEach(() => { apiRequestMock.mockReset(); });

  it("keeps client placeholders inactive while preserving persisted membership", () => {
    const repository = new ApiLearningProgressRepository();
    repository.hydrate("user-1", ["active", "placeholder"], [{ userId: "user-1", courseId: "active", isActive: true, assignmentStates: {}, materialStates: {}, updatedAt: "2026" }]);
    expect(repository.getCourseState("user-1", "active").isActive).toBe(true);
    expect(repository.getCourseState("user-1", "placeholder").isActive).toBe(false);
    expect(repository.getCourseState("user-1", "placeholder").activityVersion).toBe("none");
    expect(repository.getCourseState("user-1", "active").activityVersion).toBe("initial");
  });

  it("activates and deactivates membership without clearing hydrated progress", async () => {
    const repository = new ApiLearningProgressRepository();
    repository.hydrate("user-1", ["course-1"], [{ userId: "user-1", courseId: "course-1", isActive: true, assignmentStates: { assignment: { assignmentId: "assignment", status: "accepted" } }, materialStates: {}, updatedAt: "before" }]);
    apiRequestMock.mockResolvedValueOnce({ state: { userId: "user-1", courseId: "course-1", isActive: false, assignmentStates: {}, materialStates: {}, updatedAt: "after", activityVersion:"left" } });
    await repository.deactivateCourse("course-1");
    expect(repository.getCourseState("user-1", "course-1")).toMatchObject({ isActive: false, assignmentStates: { assignment: { status: "accepted" } } });
    expect(JSON.parse(apiRequestMock.mock.calls[0][1].body)).toEqual({ action: "deactivate-course", courseId: "course-1", expectedUserId:"user-1", activityVersion:"initial" });
  });

  it("keeps successful writes in enqueue order", async () => {
    apiRequestMock.mockImplementation(acknowledgedReading);
    const repository = new ApiLearningProgressRepository();

    repository.updateMaterialState("user-1", "course-1", "material-a", readPages(1));
    repository.updateMaterialState("user-1", "course-1", "material-b", readPages(2));

    await expect(repository.flush()).resolves.toBeUndefined();
    expect(apiRequestMock).toHaveBeenCalledTimes(2);
    expect(apiRequestMock.mock.calls.map(([,request])=>JSON.parse(request.body).activityVersion)).toEqual(["none","saved-material-a"]);
    expect(JSON.parse(apiRequestMock.mock.calls[0][1].body).materialStates).toHaveProperty("material-a");
    expect(JSON.parse(apiRequestMock.mock.calls[1][1].body).materialStates).toHaveProperty("material-b");
    expect(Object.keys(JSON.parse(apiRequestMock.mock.calls[1][1].body).materialStates)).toEqual(["material-b"]);
    expect(Object.keys(repository.getCourseState("user-1", "course-1").materialStates).sort()).toEqual(["material-a","material-b"]);
    expect(repository).not.toHaveProperty("updateAssignmentState");
    expect(JSON.parse(apiRequestMock.mock.calls[1][1].body).isActive).toBe(true);

    // The first write is now redundant with a different tab's activity.
    // Its readback does not authorize the next queued or later visit write.
    const visit = { activityVersion: "saved-material-b", segmentCount: 10 };
    const write = { revision:"v1", visit, report:vi.fn() };
    const conflict = { code:"course_activity_changed" };
    apiRequestMock.mockImplementationOnce((url, request) => {
      const { state } = acknowledgedReading(url, request);
      return { state:{ ...state, activityMatched:false, activityVersion:"other-tab" } };
    }).mockRejectedValueOnce(conflict);
    repository.updateMaterialReadingState("user-1","course-1",undefined,"material-b",readPages(2),write);
    repository.updateMaterialReadingState("user-1","course-1",undefined,"material-b",readPages(3),write);
    await expect(repository.flush()).rejects.toBe(conflict);
    expect(write.report).toHaveBeenCalledWith(conflict);
    expect(visit.activityVersion).toBe("saved-material-b");
    expect(apiRequestMock.mock.calls.slice(2).map(([,request]) => JSON.parse(request.body).activityVersion))
      .toEqual(["saved-material-b","saved-material-b"]);
    expect(repository.getCourseState("user-1","course-1").materialStates["material-b"].progress).toBe(20);
  });

  it("runs a later write after a rejected write and reports the failure through flush", async () => {
    apiRequestMock.mockRejectedValueOnce(new Error("progress write A failed")).mockImplementationOnce(acknowledgedReading);
    const repository = new ApiLearningProgressRepository();

    repository.updateMaterialState("user-1", "course-1", "material-a", readPages(1));
    repository.updateMaterialState("user-1", "course-1", "material-b", readPages(2));

    await expect(repository.flush()).rejects.toThrow("progress write A failed");
    expect(apiRequestMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(apiRequestMock.mock.calls[1][1].body).materialStates).toHaveProperty("material-b");
  });

  it("continues after a middle failure and acknowledges that failure once", async () => {
    apiRequestMock
      .mockImplementationOnce(acknowledgedReading)
      .mockRejectedValueOnce(new Error("progress write B failed"))
      .mockImplementation(acknowledgedReading);
    const repository = new ApiLearningProgressRepository();

    repository.updateMaterialState("user-1", "course-1", "material-a", readPages(1));
    repository.updateMaterialState("user-1", "course-1", "material-b", readPages(2));
    repository.updateMaterialState("user-1", "course-1", "material-c", readPages(3));

    await expect(repository.flush()).rejects.toThrow("progress write B failed");
    expect(apiRequestMock).toHaveBeenCalledTimes(3);

    repository.updateMaterialState("user-1", "course-1", "material-d", readPages(4));
    await expect(repository.flush()).resolves.toBeUndefined();
    expect(apiRequestMock).toHaveBeenCalledTimes(4);
    expect(Object.keys(repository.getCourseState("user-1","course-1").materialStates)).toEqual(["material-a","material-c","material-d"]);
  });
});

it("keeps late membership responses and stale material updates out of another account",async()=>{
  const repository=new ApiLearningProgressRepository();
  const one={userId:"one",courseId:"c",isActive:true,assignmentStates:{},materialStates:{},updatedAt:"before"};
  repository.hydrate("one",["c"],[one]);
  let resolve!:(value:unknown)=>void;
  apiRequestMock.mockReset().mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
  const response=repository.activateCourse("c");
  await vi.waitFor(() => expect(apiRequestMock).toHaveBeenCalledTimes(1));
  repository.hydrate("two",["c"],[one]);
  expect(repository.getCourseState("two","c")).toMatchObject({isActive:false,userId:"two"});
  resolve({state:one});
  await expect(response).rejects.toThrow("账号已切换");
  await expect(repository.activateCourse("c", "one")).rejects.toThrow("账号已切换");
  repository.updateMaterialState("one","c","late",{progress:100});
  await repository.flush();
  expect(apiRequestMock).toHaveBeenCalledTimes(1);
  expect(repository.getCourseState("two","c").materialStates).toEqual({});
});

describe("course membership and learning in a single session", () => {
  function fixture() {
    apiRequestMock.mockReset();
    const repository = new ApiLearningProgressRepository();
    const initial = { userId: "one", courseId: "c", isActive: true, assignmentStates: {}, materialStates: {}, updatedAt: "before" };
    repository.hydrate("one", ["c"], [initial]);
    const order: string[] = [];
    let release!: () => void;
    const first = new Promise<void>(done => { release = done; });
    let stored = true;
    apiRequestMock.mockImplementation(async (_url, request) => {
      order.push(request.method);
      if (order.length === 1) await first;
      const previous = stored;
      stored = request.method === "PUT" || JSON.parse(request.body).action === "activate-course";
      return request.method === "PUT" ? acknowledgedReading(_url,request) : { state: {
        ...initial, isActive: stored, activityVersion:"after-membership", activityMatched:true, changed:previous !== stored,
      } };
    });
    return { repository, order, release, active: () => stored };
  }

  it("finishes prior material writes before leaving the course", async () => {
    const { repository, order, release, active } = fixture();
    repository.updateMaterialState("one", "c", "chapter", readPages(2));
    await Promise.resolve();
    const leaving = repository.deactivateCourse("c");
    await Promise.resolve();
    expect(order).toEqual(["PUT"]);
    release();
    await leaving;
    await repository.flush();
    expect(order).toEqual(["PUT", "POST"]);
    expect(JSON.parse(apiRequestMock.mock.calls[1][1].body).activityVersion).toBe("saved-chapter");
    expect(active()).toBe(false);
    expect(repository.getCourseState("one", "c")).toMatchObject({
      isActive: false, materialStates: { chapter: { progress: 20 } },
    });

    // Someone else already joined. A redundant join must not lend their
    // activity version to a queued leave.
    const conflict = { code:"course_activity_changed" };
    apiRequestMock.mockResolvedValueOnce({state:{userId:"one",courseId:"c",isActive:true,
      activityMatched:false,changed:false,activityVersion:"other-tab"}}).mockRejectedValueOnce(conflict);
    const join = repository.activateCourse("c");
    const leave = repository.deactivateCourse("c");
    await expect(join).resolves.toMatchObject({ isActive:true, changed:false });
    await expect(leave).rejects.toBe(conflict);
    expect(apiRequestMock.mock.calls.slice(2).map(([,request]) => JSON.parse(request.body).activityVersion))
      .toEqual(["after-membership","after-membership"]);
  });

  it("keeps later learning active even when a previous removal response is delayed", async () => {
    const { repository, order, release, active } = fixture();
    const leaving = repository.deactivateCourse("c");
    await Promise.resolve();
    const report = vi.fn();
    repository.updateMaterialReadingState("one", "c", "recent", "chapter", readPages(3), { revision: "v1", report });
    await Promise.resolve();
    expect(order).toEqual(["POST"]);
    release();
    expect((await leaving).isActive).toBe(true);
    await repository.flush();
    expect(order).toEqual(["POST", "PUT"]);
    expect(report).toHaveBeenCalledWith(undefined);
    expect(JSON.parse(apiRequestMock.mock.calls[1][1].body)).toMatchObject({ userId: "one", revision: "v1", activityVersion: "after-membership" });
    expect(active()).toBe(true);
    expect(repository.getCourseState("one", "c")).toMatchObject({
      isActive: true, recentLessonId: "recent", materialStates: { chapter: { progress: 30 } },
    });
  });

  it("does not issue an old membership change when the account switches behind a pending write", async () => {
    const { repository, order, release } = fixture();
    repository.updateMaterialState("one","c","chapter",readPages(5));
    await Promise.resolve();
    const leaving = repository.deactivateCourse("c");
    repository.hydrate("two",["c"],[]);
    release();
    await expect(leaving).rejects.toThrow("账号已切换");
    expect(order).toEqual(["PUT"]);
    await repository.flush();
    expect(repository.getCourseState("two","c").isActive).toBe(false);
  });

  it("reports a failed membership request to its caller once and permits a retry", async () => {
    const { repository } = fixture();
    const failure = new Error("membership unavailable");
    apiRequestMock.mockRejectedValueOnce(failure).mockResolvedValueOnce({
      state: { userId: "one", courseId: "c", isActive: false, assignmentStates: {}, materialStates: {} },
    });
    await expect(repository.deactivateCourse("c")).rejects.toBe(failure);
    expect(repository.getCourseState("one", "c").isActive).toBe(true);
    await expect(repository.deactivateCourse("c")).resolves.toMatchObject({ isActive: false });
    await expect(repository.flush()).resolves.toBeUndefined();
  });

  it("does not acknowledge an earlier material failure by changing membership", async () => {
    const { repository } = fixture();
    apiRequestMock.mockRejectedValueOnce(new Error("material unavailable")).mockResolvedValueOnce({
      state: { userId: "one", courseId: "c", isActive: false, assignmentStates: {}, materialStates: {} },
    });
    repository.updateMaterialState("one", "c", "chapter", readPages(2));
    await expect(repository.deactivateCourse("c")).resolves.toMatchObject({ isActive: false });
    await expect(repository.flush()).rejects.toThrow("material unavailable");
    expect(repository.getCourseState("one","c")).toMatchObject({isActive:false});
    expect(repository.getCourseState("one","c").materialStates).not.toHaveProperty("chapter");
    await expect(repository.flush()).resolves.toBeUndefined();
  });

  it("rejects a response for a different course before replacing local progress", async () => {
    const { repository } = fixture();
    apiRequestMock.mockResolvedValueOnce({ state: { userId: "one", courseId: "other", isActive: false } });
    await expect(repository.deactivateCourse("c")).rejects.toThrow("课程与请求不匹配");
    expect(repository.getCourseState("one","c")).toMatchObject({ courseId: "c", isActive: true });
  });
});
