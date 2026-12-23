import { atlasEnabled } from "@/shared/atlasVisibility";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NotFoundPage } from "./PlaceholderPages";

describe("404 page (N50)", () => {
  it("renders the 404 explanation without an unavailable map link", () => {
    const html = renderToStaticMarkup(<NotFoundPage onHome={vi.fn()} onArchive={vi.fn()} />);
    expect(html).toContain("404");
    expect(html).toContain("找不到这个页面");
    expect(html).toContain("回到首页");
    expect(html.includes("打开档案")).toBe(atlasEnabled);
    expect(html).toContain("搜索课程、学习点或页面");
    expect(html).toContain("⌘K");
  });
});
