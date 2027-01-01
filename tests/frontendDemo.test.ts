import { describe, it, expect, vi, afterEach } from "vitest";
import { Classroom, type Actor } from "@/app/preview/classroom";
import { respond } from "@/app/preview/respond";
import { project } from "@/demo/preview/classroom/edition";
import { records } from "@/app/preview/records";

function account(role: "student" | "teacher"): Actor {
  return { userId: role, profile: { role, capabilities: [], displayName: role } };
}
function request(room: Classroom, action: string, body?: object, id = "") {
  const query = new URLSearchParams({ resource: "classwork", action, id });
  return respond(room, new URL("/api/learner?" + query, "https://example.test"),
    body ? "POST" : "GET", JSON.parse(JSON.stringify(body ?? {})), vi.fn());
}

describe("signed-in classroom preview", () => {
  it("keeps the previous release, publishes only selected tasks and shares the new plan across logins", () => {
    const room = new Classroom();
    const first = room.data.editions[0];
    const { courseId, classId } = first.grant;
    const milestones = room.practice.milestones!;
    room.changeAccount(account("teacher"));
    expect(first.links).toHaveLength(2);
    const task = first.links[0].source;
    milestones.mark(courseId, task, false);
    const draft = project(room.book(courseId));
    const settings = Object.fromEntries(draft.tasks.slice(0, 3).map((t, i) => [t.id, i !== 1]));
    const publish = { course: courseId, classId, requestId: "publish", mode: "update", digest: draft.digest,
      revision: draft.revision, taskIds: Object.keys(settings) };
    room.practice.publish(courseId, classId, settings, publish.requestId);
    expect(request(room, "publish", publish)).toMatchObject({ count: 2 });
    request(room, "publish", publish);
    expect(room.data.editions).toHaveLength(2);
    room.changeAccount();
    expect(() => request(room, "mine")).toThrow();
    const reloaded = new Classroom(JSON.parse(JSON.stringify(room.data)));
    reloaded.changeAccount(account("student"));
    const {grant,rows,privateIds} = reloaded.data.editions[0];
    expect(rows).toHaveLength(2);
    expect(privateIds).toEqual([draft.tasks[1].id]);
    expect(reloaded.practice.milestones!.read(courseId, grant.revision, classId).has(task)).toBe(false);
    expect(reloaded.practice.milestones!.read(courseId, first.grant.revision, classId).has(task)).toBe(true);
    expect(() => request(reloaded, "publish", publish)).toThrow();
    expect(() => reloaded.practice.milestones!.mark(courseId, task, true)).toThrow();
  });

  it("uses the class request shapes for submission, retry, withdrawal, review and records", () => {
    const room = new Classroom();
    const row = room.rows[0];
    const payload = { requestId: "send", artifact: { version: 2, response: { kind: "answer", text: "示例回答" } } };
    room.changeAccount(account("student"));
    request(room, "start", {}, row.id);
    request(room, "submit", payload, row.id);
    request(room, "submit", payload, row.id);
    expect(room.history(row.id)).toHaveLength(1);
    const old = room.history(row.id)[0].id;
    request(room, "withdraw", { id: old, source: "panel" });
    expect(room.current(row).latest).toBeNull();
    request(room, "submit", { ...payload, requestId: "again" }, row.id);
    const { id } = room.history(row.id)[0];
    const judgments = room.task(row).acceptanceCriteria.map((rubric,index) =>
      ({index, rubric, evidence: "符合标准", passed: true}));
    const review = {judgments, feedback:"已核对"};
    expect(() => request(room, "review", review, id)).toThrow();
    room.changeAccount(account("teacher"));
    expect(() => request(room, "review", review, old)).toThrow();
    expect(() => request(room, "review", { ...review, judgments: [] }, id)).toThrow();
    expect(request(room, "review", review, id)).toMatchObject({receipt:{status:"accepted"}});
    room.changeAccount(account("student"));
    expect(request(room, "own-submission", undefined, id)).toMatchObject({submission:{status:"accepted",feedback:"已核对"}});
    expect(records(room, new URLSearchParams()).resultTotal).toBe(1);
    expect(records(room, new URLSearchParams("history=1")).resultTotal).toBe(2);
  });
});

describe("live data isolation", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  it("keeps the normal build on its existing transport", async () => {
    vi.stubEnv("VITE_EDUFLOW_FRONTEND_DEMO", "false");
    const {previewResponse, installPreviewTransport} = await import("@/shared/api/previewTransport");
    expect(() => installPreviewTransport(vi.fn())).toThrow();
    expect(previewResponse(new URL("https://example.test/api/courses"), "GET")).toBeUndefined();
  });
  it("only lets the authenticated profile read and login operations through", async () => {
    vi.stubEnv("VITE_EDUFLOW_FRONTEND_DEMO", "true");
    vi.stubEnv("VITE_SUPABASE_URL", "https://accounts.example.test");
    const {isLoginRequest, previewResponse, installPreviewTransport} = await import("@/shared/api/previewTransport");
    const url = (path: string) => new URL(path, "https://accounts.example.test");
    expect(isLoginRequest(url("/auth/v1/token?grant_type=password"),"POST")).toBe(true);
    expect(isLoginRequest(url("/auth/v1/logout?scope=local"),"POST")).toBe(true);
    expect(isLoginRequest(url("/auth/v1/logout?scope=global"),"POST")).toBe(false);
    expect(isLoginRequest(url("/rest/v1/courses"),"GET")).toBe(false);
    expect(isLoginRequest(url("/auth/v1/user"),"PUT")).toBe(false);
    const profile = url("/api/knowledge?view=profile");
    expect(previewResponse(profile, "GET")).toBeUndefined();
    expect(() => previewResponse(url("/api/courses"), "GET")).toThrow();
    installPreviewTransport(() => new Response(null, {status:422}));
    expect(previewResponse(profile, "POST")?.status).toBe(422);
    expect(previewResponse(url("/api/unknown"), "GET")?.status).toBe(422);
    expect(previewResponse(url("/api/unknown"), "POST", new FormData())?.status).toBe(403);
  });
});
