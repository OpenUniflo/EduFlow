import { describe, expect, it } from "vitest";
import { historyRunBannerText } from "./historySelection";

describe("historyRunBannerText", () => {
  it("includes time, status and frozen variable environment name", () => {
    expect(historyRunBannerText({ createdAt: "2026-01-02T03:04:05.000Z", revision: 3, variableEnvironment: "开发" }, "运行成功", () => "2026/1/2 11:04:05"))
      .toBe("只读快照 · 2026/1/2 11:04:05 · 运行成功 · 流程版本 3（本 Run 实际版本） · 开发");
  });

  it("omits the environment segment when the run has no variable environment", () => {
    expect(historyRunBannerText({ createdAt: "2026-01-02T03:04:05.000Z", variableEnvironment: null }, "运行成功", () => "时间"))
      .toBe("只读快照 · 时间 · 运行成功");
  });
});
