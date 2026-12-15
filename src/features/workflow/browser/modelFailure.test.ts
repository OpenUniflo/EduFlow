import { describe, expect, it } from "vitest";
import { modelFailure } from "./modelFailure";

describe("personal model failures", () => {
  it.each([[401, "密钥"], [403, "权限"], [429, "额度"], [503, "暂时不可用"], [504, "超时"]] as const)(
    "reports HTTP %i without reflecting provider payloads", (statusCode, hint) => {
      const cause = Object.assign(new Error("不应显示的请求原文"), { statusCode });
      const message = String(modelFailure(cause));
      expect(message).toContain(String(statusCode));
      expect(message).toContain(hint);
      expect(message).not.toContain(cause.message);
    });
  it("preserves policy errors and cancellation", () => {
    const issue = new Error("请重新启动并确认");
    expect(modelFailure(issue)).toBe(issue);
    const aborted = new DOMException("停止", "AbortError");
    expect(modelFailure(aborted)).toBe(aborted);
  });
});
