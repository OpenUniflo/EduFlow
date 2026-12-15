import { describe, expect, it } from "vitest";
import { submittedWorkUrl, teacherSubmissionUrl } from "./receiptLinks";

describe("submitted workflow navigation", () => {
  it("opens the exact work and run and safely encodes each identity", () => {
    const url = new URL(submittedWorkUrl("work / a", "receipt&1", "first/run"), "https://app.example");
    expect(url.pathname).toBe("/works/work%20%2F%20a");
    expect(Object.fromEntries(url.searchParams)).toEqual({submission:"receipt&1", run:"first/run"});
  });

  it("preserves comparison context while selecting the student's frozen workflow", () => {
    const filters = new URLSearchParams({group:"g", left:"a", right:"b", case:"c", run:"stale"});
    const link = teacherSubmissionUrl("b", {workflowId:"work-b", runId:"case-b"}, filters);
    const url = new URL(link, "https://app.example");
    expect(url.pathname).toBe("/works/work-b");
    expect(Object.fromEntries(url.searchParams)).toEqual({group:"g", left:"a", right:"b", case:"c", run:"case-b", review:"1", submission:"b"});
    expect(filters.get("run")).toBe("stale");
    const version = new URL(submittedWorkUrl("work-a","a2",undefined,url.searchParams),url);
    expect(version.searchParams.has("run")).toBe(false);
  });
});
