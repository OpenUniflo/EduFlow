// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { PanelActions } from "@/features/home/PanelActions";
import { coursePageHref, courseRouteEntry, rightPanelFromParams, rightPanelParams } from "@/features/home/panelParams";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import type { RightPanel } from "@/features/home/rightPanel";
import { coursePlaneTarget } from "@/features/archive/model/courseFit";

const read = (path: string) => readFileSync(path, "utf8");

describe("one panel expand action", () => {
  it("renders one 放大 button and no separate page-entry button", () => {
    const html = renderToStaticMarkup(<MemoryRouter><PanelActions expand={{ kind: "in-place", onOpen: vi.fn() }} /></MemoryRouter>);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain("放大");
    expect(html).not.toContain("进入");
    expect(html).not.toMatch(/<a\b/);
    const page = renderToStaticMarkup(<MemoryRouter><PanelActions expand={{ kind: "page", href: "/records" }} /></MemoryRouter>);
    expect(page.match(/<a\b/g)).toHaveLength(1);
    expect(page).toContain('href="/records"');
    expect(page).toContain("放大");
    expect(page).not.toContain("进入");
    expect(page).not.toContain("<button");
  });

  it("restores the full conversation URL after expanding a panel", async () => {
    const original = "/?conversation=sample&panel=1#latest";
    const router = createMemoryRouter([
      { path: "/", element: <PanelActions expand={{ kind: "page", href: "/records" }} /> },
      { path: "/records", element: <span>Records</span> }
    ], { initialEntries: [original] });
    const container = document.createElement("div");
    const root = createRoot(container);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
    try {
      await act(async () => root.render(<RouterProvider router={router} />));
      const link = container.querySelector<HTMLAnchorElement>('a[href="/records"]');
      expect(link).not.toBeNull();
      await act(async () => link!.click());
      expect(router.state.location.pathname).toBe("/records");
      expect(router.state.location.state?.returnTo).toBe(original);
      await act(async () => { await router.navigate(router.state.location.state.returnTo); });
      const { pathname, search, hash } = router.state.location;
      expect(pathname + search + hash).toBe(original);
    } finally {
      await act(async () => root.unmount());
      router.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("has one expand action in every affected panel", () => {
    const panels = [
      "src/features/home/MaterialPanel.tsx",
      "src/features/home/HomeRoutePanel.tsx",
      "src/features/home/KnowledgePanel.tsx",
      "src/features/home/RecordsPanel.tsx",
      "src/features/home/CourseBriefPanel.tsx",
      "src/features/course/practice/PracticeObject.tsx"
    ];
    for (const path of panels) {
      const source = read(path);
      expect(source).toContain("<PanelActions expand=");
      expect(source).not.toContain("enterLabel=");
      expect(source).not.toContain("onEnter=");
    }
  });

  it("removes the material-specific overlay", () => {
    const source = read("src/features/home/MaterialPanel.tsx");
    expect(source).not.toContain("createPortal");
    expect(source).not.toContain("expanded");
    expect(source).not.toContain("ef-object-dialog");
    expect(source).toContain("/materials/");
    expect(source).toContain("?segment=");
  });

  it("declares a dedicated page for knowledge, records and brief", () => {
    expect(read("src/features/home/KnowledgePanel.tsx")).toContain("archiveHref");
    expect(read("src/features/home/RecordsPanel.tsx")).toContain('href: "/records"');
    expect(read("src/features/home/CourseBriefPanel.tsx")).toContain("/courses/create?briefId=");
    expect(read("src/features/home/MaterialPanel.tsx")).toContain("/materials/");
  });

  it("restores the right panel from the conversation address", () => {
    const page = read("src/features/learning/pages/LearningPage.tsx");
    expect(page).toContain("rightPanelFromParams(searchParams)");
    expect(page).toContain("rightPanelParams(searchParams, rightPanel)");
    expect(read("src/features/home/panelParams.ts")).toContain('next.set("object", "practice")');
  });

  it("opens the chapter page focused on that chapter", () => {
    expect(read("src/features/course/pages/CourseGraphPage.tsx")).toContain("focusChapterId={chapterId}");
    expect(read("src/features/course/pages/CourseLearnerRoutePage.tsx")).toContain("focusNodeId={focusNodeId}");
  });

  it("preserves edition and route on course entry and keeps the task-only panel footer", () => {
    const route = read("src/features/home/HomeRoutePanel.tsx");
    expect(route).toContain('{mode === "page" ? enterCourse : null}');
    expect(route).toContain('<Link className={`ef-ui-btn ef-ui-btn--${mode === "page" ? "ghost" : "primary"} ef-ui-btn--32`} to={courseHref} state={pageState}>');
    expect(route).toContain('issued?.tasksOnly ? issued.href : routeHref(issued?.href ??');
    expect(route).toContain('to={routeHref(focusedHref)}');
    expect(route).toContain('"view=route"');
    expect(route).toContain('const pageState = { ...courseEntryState(entrySource, returnTo), returnTo }');
    expect(route).toMatch(/to=\{courseHref\} state=\{pageState\}>\s*<ArrowRight size=\{14\} aria-hidden="true" \/>进入课程\s*<\/Link>/);
    expect(route).toContain('<PanelActions expand={{ kind: "in-place", onOpen: () => changeMode("page") }} variant="secondary"');
    expect(route).toMatch(/<footer className="ef-home-route-panel-foot">[\s\S]*\{mode === "side" \? enterCourse : null\}[\s\S]*<\/footer>/);
    const css = read("src/features/home/home.css");
    expect(css).toContain('.ef-home-route-panel[data-at="side"] .ef-home-route-panel-head h2');
    expect(css).toContain("-webkit-line-clamp: 2");
  });

  it("keeps the route and task dedicated pages", () => {
    const route = read("src/features/home/HomeRoutePanel.tsx");
    const destinations = read("src/features/home/panelParams.ts");
    expect(destinations).toContain("/chapters/");
    expect(destinations).toContain("/courses/${encodeURIComponent(courseId)}");
    expect(route).toContain("issued?.href ?? coursePageHref({ courseId, chapterId, edition })");
    expect(read("src/features/home/MyPanel.tsx")).toContain("to={coursePageHref(target)}");
    expect(read("src/features/home/useClassRoute.ts")).toContain("coursePageHref({ deliveryId: entry.id })");
    expect(coursePageHref({ courseId: "a/b", chapterId: "ch 1", edition: "v/2" }))
      .toBe("/courses/a%2Fb/chapters/ch%201" + (coursePreviewEnabled ? "?edition=v%2F2" : ""));
    expect(coursePageHref({ deliveryId: "d/2" })).toBe("/classwork/d%2F2/course");
    expect(route).not.toContain("立体视图");
    const practice = read("src/features/course/practice/PracticeObject.tsx");
    expect(practice).toContain("/assignments/");
    expect(practice).toContain("attemptId=");
    expect(practice).not.toContain("onOpenImmersive");
  });
});

describe("panel URL state", () => {
  const panels: RightPanel[] = [
    { kind: "my" },
    { kind: "route", courseId: "course", chapterId: "chapter", nodeId: "node" },
    { kind: "practice", courseId: "course", assignmentId: "task", title: "任务", attemptId: "attempt" },
    { kind: "material", courseId: "course", materialId: "material", segmentId: "segment" },
    { kind: "knowledge", nodeId: "node" },
    { kind: "records" },
    { kind: "brief", messageId: "message" }
  ];

  for (const panel of panels) {
    it(`round-trips ${panel.kind}`, () => {
      const params = rightPanelParams(new URLSearchParams("session=s1"), panel);
      const parsed = rightPanelFromParams(params);
      if (panel.kind === "practice") expect(parsed).toMatchObject({ kind: "practice", courseId: "course", assignmentId: "task", attemptId: "attempt" });
      else expect(parsed).toEqual(panel);
    });
  }

  it("returns from a course directly to My while retaining the conversation", () => {
    const location = {
      pathname: "/",
      search: "?session=s1&object=route&objectCourseId=course&objectChapterId=ch&objectNodeId=n&from=my",
      hash: "#latest"
    };
    const entry = courseRouteEntry(location, { kind: "my" });
    expect(entry).toEqual({ entrySource: "my", entryReturnTo: "/?session=s1&panel=1#latest" });
    const target = new URL(entry.entryReturnTo, "https://example.test");
    expect(rightPanelFromParams(target.searchParams)).toEqual({ kind: "my" });
  });

  it("preserves a route entered from a conversation", () => {
    const search = "?object=route&objectCourseId=course&fromMessage=msg";
    expect(courseRouteEntry({ pathname: "/", search, hash: "" }, { kind: "none" }))
      .toEqual({ entrySource: "home", entryReturnTo: "/" + search });
  });

  it("removes stale object parameters when the panel closes", () => {
    const params = rightPanelParams(new URLSearchParams("session=s1&object=records&objectNodeId=old"), { kind: "none" });
    expect(params.get("object")).toBeNull();
    expect(params.get("objectNodeId")).toBeNull();
    expect(params.get("session")).toBe("s1");
  });
});

describe("course plane default target", () => {
  it("centres readable courses inside asymmetric insets until they exceed available width", () => {
    const base = { mode:"readable" as const, anchor:{x:-200,y:400,width:200,height:100},
      centerX:0,centerY:0,viewportWidth:1000,viewportHeight:800,insets:{left:300,right:100,top:0,bottom:0},
      pxPerWorld:1,edgePadding:20,availableHeight:760 };
    for(const planeWidth of [280,560]) expect(coursePlaneTarget({...base,planeWidth}).x).toBe(-100);
    expect(coursePlaneTarget({...base,planeWidth:561}).x).toBe(-20);
  });
  it("places the current chapter at the left edge with normal padding", () => {
    const target = coursePlaneTarget({
      mode: "readable",
      anchor: { x: -500, y: 500, width: 200, height: 100 },
      centerX: 0, centerY: 0, viewportWidth: 1280, viewportHeight: 900,
      insets: { left: 12, right: 12, top: 188, bottom: 96 },
      pxPerWorld: 0.75, edgePadding: 24, availableHeight: 568
    });
    const screenX = 640 + (-500 - target.x) * 0.75;
    expect(screenX).toBeCloseTo(36, 4);
  });

  it("centres a fitting chapter vertically and top-aligns a taller one", () => {
    const base = {
      mode: "readable" as const,
      anchor: { x: -500, y: 500, width: 200, height: 100 },
      centerX: 0, centerY: 0, viewportWidth: 1280, viewportHeight: 900,
      insets: { left: 12, right: 12, top: 188, bottom: 96 },
      pxPerWorld: 0.75, edgePadding: 24, availableHeight: 568
    };
    const centered = coursePlaneTarget(base);
    const centerScreenY = 450 - ((500 - 50) - centered.y) * 0.75;
    expect(centerScreenY).toBeCloseTo(496, 4);
    const tall = coursePlaneTarget({ ...base, anchor: { ...base.anchor, height: 1000 } });
    const topScreenY = 450 - (500 - tall.y) * 0.75;
    expect(topScreenY).toBeCloseTo(212, 4);
  });

  it("keeps the whole plane centred for fit-all", () => {
    const target = coursePlaneTarget({
      mode: "all", centerX: 10, centerY: 20, viewportWidth: 1280, viewportHeight: 900,
      insets: { left: 12, right: 12, top: 188, bottom: 96 },
      pxPerWorld: 0.75, edgePadding: 24, availableHeight: 568
    });
    expect(target.x).toBe(10);
    expect(target.y).toBeCloseTo(20 + (188 - 96) / 2 / 0.75, 4);
  });
});
