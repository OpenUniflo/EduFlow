import { atlasEnabled } from "@/shared/atlasVisibility";
import { describe, expect, it } from "vitest";
import { archiveHref } from "@/features/archive/model/atlasParams";
import {
  COURSE_ENTRY_LABELS,
  courseEntryState,
  courseViewFromSearch,
  courseViewSearch,
  resolveCourseEntry
} from "./courseEntry";

describe("Course entry return target", () => {
  const fallback = atlasEnabled
    ? { source: "archive", label: "档案", returnTo: "/archive?focus=course%3Acourse-a" }
    : { source: "home", label: "首页", returnTo: "/" };
  it("falls back to Home when no source is known", () => {
    const entry = resolveCourseEntry(null, "course-a");
    expect(entry).toEqual(fallback);
  });

  it("uses the explicit source and return path carried by the route state", () => {
    const home = resolveCourseEntry(courseEntryState("home", "/?conversation=1"), "course-a");
    expect(home).toMatchObject({ source: "home", label: "首页", returnTo: "/?conversation=1" });
    const my = resolveCourseEntry(courseEntryState("my", "/?panel=1"), "course-a");
    expect(my).toMatchObject({ source: "my", label: "我的", returnTo: "/?panel=1" });
  });

  it("infers the source from the existing returnTo state for legacy entries", () => {
    expect(resolveCourseEntry({ returnTo: archiveHref({ focus: "course:course-a" }) }, "course-a")).toMatchObject(fallback);
    expect(resolveCourseEntry({ returnTo: "/works?filter=practice" }, "course-a")).toMatchObject({ source: "works", label: "作品", returnTo: "/works?filter=practice" });
    expect(resolveCourseEntry({ returnTo: "/records" }, "course-a")).toMatchObject({ source: "records", label: "记录" });
    for (const returnTo of ["/courses/other?edition=1", "/classwork/delivery/course?view=route"]) {
      expect(resolveCourseEntry({ returnTo }, "course-a")).toEqual({ source: "course", label: "原课程", returnTo });
    }
  });

  it("rejects foreign or unsafe return paths", () => {
    expect(resolveCourseEntry(courseEntryState("home", "https://example.com"), "course-a")).toMatchObject(fallback);
    expect(resolveCourseEntry({ returnTo: "//example.com" }, "course-a")).toMatchObject(fallback);
    expect(resolveCourseEntry({ returnTo: "/\\example.com" }, "course-a")).toMatchObject(fallback);
  });

  it("has one label for every source", () => {
    expect(Object.keys(COURSE_ENTRY_LABELS).sort()).toEqual(["archive", "course", "home", "my", "records", "teaching", "works"]);
  });
});

describe("Course view URL", () => {
  it("defaults to the tree and keeps explicit route selections", () => {
    expect(courseViewFromSearch("?view=course")).toBe("tree");
    expect(courseViewFromSearch("")).toBe("tree");
    expect(courseViewFromSearch("?view=project")).toBe("tree");
    expect(courseViewFromSearch("?view=route")).toBe("route");
    expect(courseViewSearch("?focus=knowledge:k1&view=course", "route").toString()).toBe("focus=knowledge%3Ak1&view=route");
    expect(courseViewSearch("?focus=knowledge:k1", "tree").toString()).toBe("focus=knowledge%3Ak1&view=course");
  });
});
