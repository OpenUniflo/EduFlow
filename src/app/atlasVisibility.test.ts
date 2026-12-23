import { describe, expect, it, vi } from "vitest";
import { rightPanelFromParams } from "@/features/home/panelParams";
import { atlasEnabled, coursePreviewEnabled, knowledgePanelHref } from "@/shared/atlasVisibility";
import { changeSurface, courseViewState } from "@/features/course/classroom/editorView";

it("uses the requested course and map switches in the actual compiled bundle", () => {
  const preview = Boolean(process.env.EDUFLOW_PLAN_C_PREVIEW);
  expect(coursePreviewEnabled).toBe(preview);
  expect(atlasEnabled).toBe(preview && process.env.EDUFLOW_PLAN_C_DISABLE_ATLAS !== "1");
});

describe("Course navigation with the standalone map closed", () => {
  it("still opens knowledge details for IDs with query delimiters", () => {
    const nodeId = "a?b&c=章节#1";
    const link = new URL(knowledgePanelHref(nodeId), "https://example.org");
    expect(link.pathname).toBe("/");
    expect(rightPanelFromParams(link.searchParams)).toEqual({ kind: "knowledge", nodeId });
  });

  it("keeps the course anchor and explicit view when changing surfaces", () => {
    const input = new URLSearchParams("focus=knowledge:a");
    expect(courseViewState(input, "tree")).toBe("tree");
    const route = changeSurface(input, "route", false, "a");
    expect(courseViewState(route, "tree")).toBe("route");
    const tree = changeSurface(route, "tree", true, "a");
    expect(tree.get("anchor")).toBe("a");
    expect(tree.get("layer")).toBe("practice");
    expect(courseViewState(tree, "route")).toBe("tree");
  });

  it("hides sharing even when the sample social UI is configured", async () => {
    vi.stubEnv("VITE_EDUFLOW_SOCIAL_PREVIEW", "true");
    try {
      const { showSocialPreview } = await import("@/shared/browser/socialPreview");
      expect(showSocialPreview()).toBe(atlasEnabled);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
