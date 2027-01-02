// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { ApiRequestError } from "@/shared/api/apiClient";
import { routeOnlyKnowledgeGraph, routeOnlyRuntime as base } from "../runtime/courseFoundation.fixture";
import { readNewCourseText,keepNewCourseText,clearCourseEditorInputs, courseInputScope, discardCourseEditorInputs, restoreCourseEditorInputs, retainCourseEditorInputs } from "../authoring/courseEditorInputs";
import type { CourseAuthoringDraftRepository, PersistedCourseAuthoringDraft } from "../authoring/CourseAuthoringDraftRepository";
import { ClassCourseEditor } from "./ClassCourseEditor";

const { getDraft, saveDraft, request } = vi.hoisted(() => ({
  getDraft: vi.fn<CourseAuthoringDraftRepository["getDraft"]>(),
  saveDraft: vi.fn<CourseAuthoringDraftRepository["saveDraft"]>(),
  request: vi.fn(),
}));
vi.mock("@/app/services/applicationServices", () => ({
  applicationServices: {
    courseAuthoringDraftRepository: { getDraft, saveDraft },
    knowledgeRepository: { getVisibleGraph: () => routeOnlyKnowledgeGraph },
  },
}));
vi.mock("@/shared/api/apiClient", () => ({
  apiRequest: request,
  ApiRequestError: class extends Error {
    constructor(public code: string, message: string, public status: number) { super(message); }
  },
}));
vi.mock("./client", async importOriginal => ({
  ...await importOriginal<typeof import("./client")>(), useClassData: () => ({}),
}));
vi.mock("../authoring/AssignmentAuthoringEditor", () => ({ AssignmentAuthoringEditor: () => null }));
vi.mock("./TeacherCoursePreview", () => ({ TeacherCoursePreview: () => null }));
vi.mock("./PublishPanel", () => ({ PublishPanel: () => null }));
vi.mock("./RatingStudio", () => ({ Modal: ({ footer }: { footer: ReactNode }) => footer }));
vi.mock("./ClassCourseCanvas", () => ({
  ClassCourseCanvas: ({ edit, nodeDetail, designStatus, back }: {edit: { options: ReactNode }; nodeDetail?: ReactNode; designStatus: string; back(): void}) =>
    <><button onClick={back}>返回</button>{edit.options}{nodeDetail}{designStatus}</>,
}));

const authority = { actor: "teacher", courseId: base.course.id, courseRevision: base.revision, canEdit: true, canPublish: true };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

it("closes the revoked form, restores only unsaved input against a matching new read, and never replays a save", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let draft: PersistedCourseAuthoringDraft | null = null;
  let permitted = true;
  getDraft.mockImplementation(async () => ({ authority, draft, baseMicroPaths: [] }));
  saveDraft.mockImplementation(async (_, payload) => {
    const result = { revision: payload.expectedRevision + 1, updatedAt: "sample" };
    draft = { ...payload, ...result };
    return result;
  });
  request.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/courses?")) return { course: { ...base, course: { ...base.course, classScoped: true } } };
    if (!permitted) throw new ApiRequestError("authoring_forbidden", "denied", 403);
    return { ...authority, draftRevision: draft?.revision ?? 0 };
  });
  const open = (key: number, query = "info=1") => act(async () => root.render(
    <MemoryRouter key={key} initialEntries={["/edit/" + base.course.id + "?" + query]}>
      <Routes>
        <Route path="/edit/:courseId" element={<ClassCourseEditor owner={authority.actor}/>}/>
        <Route path="/teaching" element={null}/>
      </Routes>
    </MemoryRouter>
  ));
  const field = () => host.querySelector("textarea")!;
  const edit = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const click = (text: string) => act(async () => Array.from(host.querySelectorAll("button")).find(button => button.textContent === text)!.click());
  try {
    await open(1);
    await edit("A11");
    await click("保存");
    expect(saveDraft).toHaveBeenCalledOnce();
    expect(sessionStorage.length).toBe(0);
    await click("课程概览");
    await edit("B11");
    field().focus();
    field().setSelectionRange(1, 3);
    await act(async () => {
      for (const event of ["focus", "online", "focus"]) window.dispatchEvent(new Event(event));
    });
    expect(document.activeElement).toBe(field());
    expect([field().selectionStart, field().selectionEnd]).toEqual([1, 3]);
    permitted = false;
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(field()).toBeNull();
    expect(host.textContent).not.toContain("B11");
    expect(JSON.stringify(localStorage)).not.toContain("B11");
    expect(JSON.stringify(sessionStorage)).not.toContain(base.course.title);
    permitted = true;
    await open(2);
    expect(field().value).toBe("B11");
    expect(saveDraft).toHaveBeenCalledOnce();
    await click("保存");
    expect(saveDraft.mock.calls[1][1]).toMatchObject({ expectedRevision: 1, state: { courseInfo: { targetOutcome: "B11" } } });
    expect(sessionStorage.length).toBe(0);
    const node = "node=" + base.curriculumCoverages[0].nodeId;
    await open(3, node);
    await edit("Pending lesson text");
    await open(4, node);
    expect(field().value).toBe("Pending lesson text");
    await click("返回");
    await click("放弃修改");
    expect(sessionStorage.length).toBe(0);
    expect(saveDraft).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("isolates tab edits by authorized course, edition and revision, including the first unsaved input", () => {
  const scope = courseInputScope(authority.actor, base, 0, authority)!;
  const map = { title: "Map", chapters: [{ id: "c", title: "Chapter", nodes: [
    { id: "point", title: "Point", content: "", materials: [], tasks: [] },
  ] }] };
  const retain = () => retainCourseEditorInputs(scope, 0, base.course, {
    info: { title: "New name", targetOutcome: "" }, buffers: { point: "Pending", removed: "No longer visible" },
  });
  const read = (identity = scope, revision = 0) => restoreCourseEditorInputs(identity, revision, base.course, map);
  retain();
  clearCourseEditorInputs(authority.actor);
  expect(read()).toEqual({ info: { title: "New name", targetOutcome: "" }, buffers: { point: "Pending" } });
  expect(read({ ...scope, actor: "other" })).toEqual({ buffers: {} });
  expect(read({ ...scope, courseId: "other" })).toEqual({ buffers: {} });
  expect(read({ ...scope, courseRevision: "new" })).toEqual({ buffers: {}, conflict: true });
  expect(read(scope, 1)).toEqual({ buffers: {}, conflict: true });
  for (const invalid of [{ actor: "new" }, { courseId: "new" }, { courseRevision: "new" }, { draftRevision: 1 },
    { canEdit: false }, { maintenance: { id: "temporary", expiresAt: "", remaining: 1000 } }]) {
    expect(courseInputScope(authority.actor, base, 0, { ...authority, ...invalid })).toBeUndefined();
  }
  discardCourseEditorInputs(scope);
  expect(read()).toEqual({ buffers: {} });
  retain();
  clearCourseEditorInputs("other");
  expect(sessionStorage.length).toBe(0);
  retain();
  clearCourseEditorInputs();
  expect(sessionStorage.length).toBe(0);
  retain();
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3_600_001);
  expect(read()).toEqual({ buffers: {} });
  clearCourseEditorInputs(authority.actor);
  expect(sessionStorage.length).toBe(0);
});

it("retains new-course fields for this tab only and clears them on completion, expiry and account change",()=>{
  const form={title:"新课",goal:"练习",description:"描述"};
  const blank={title:"",goal:"",description:""};
  keepNewCourseText("teacher",form);
  expect(readNewCourseText("teacher")).toEqual(form);
  expect(readNewCourseText("other")).toEqual(blank);
  clearCourseEditorInputs("other");
  expect(readNewCourseText("teacher")).toEqual(blank);
  keepNewCourseText("teacher",form);
  keepNewCourseText("teacher",blank);
  expect(readNewCourseText("teacher")).toEqual(blank);
  keepNewCourseText("teacher",form);
  vi.spyOn(Date,"now").mockReturnValue(Date.now()+3600001);
  expect(readNewCourseText("teacher")).toEqual(blank);
});
