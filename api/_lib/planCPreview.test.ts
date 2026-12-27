import { describe, expect, it } from "vitest";
import { planCPreview } from "./planCPreview";
const target = "a".repeat(20);
const url = "https://" + target + ".supabase.co";
const preview = { EDUFLOW_PLAN_C_PREVIEW: target, VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "prototype",
  SUPABASE_URL: url, VITE_SUPABASE_URL: url };

describe("plan C release isolation", () => {
  it("keeps existing deployments unchanged unless explicitly enabled", () => {
    expect(planCPreview({})).toBe(false);
    expect(planCPreview(preview)).toBe(true);
  });
  it.each([{ VERCEL_ENV: "production" }, { VERCEL_GIT_COMMIT_REF: "main" },
    { SUPABASE_URL: url + ".invalid" }, { VITE_SUPABASE_URL: "https://example.invalid" },
    { EDUFLOW_PLAN_C_PREVIEW: "local" }])("rejects mixed configuration %o", change => {
    expect(() => planCPreview({ ...preview, ...change })).toThrow();
  });
  it("allows a local pair only outside Vercel", () => {
    const local = "http://127.0.0.1:54321";
    const env = { SUPABASE_URL: local, VITE_SUPABASE_URL: local, EDUFLOW_PLAN_C_PREVIEW: "local" };
    expect(planCPreview(env)).toBe(true);
    expect(() => planCPreview({ ...env, VERCEL: "1" })).toThrow();
    const rehearsal = { ...env, EDUFLOW_PLAN_C_PREVIEW: "", EDUFLOW_PLAN_C_RELEASE: "isolated" };
    expect(planCPreview(rehearsal)).toBe(true);
    expect(() => planCPreview({ ...rehearsal, EDUFLOW_PLAN_C_PREVIEW: "local" })).toThrow();
    expect(() => planCPreview({ ...rehearsal, VERCEL_ENV: "preview" })).toThrow();
    expect(() => planCPreview({ ...rehearsal, VITE_SUPABASE_URL: url })).toThrow();
    expect(() => planCPreview({ ...env, EDUFLOW_BROWSER_RUNTIME: "1" })).toThrow();
    expect(() => planCPreview({ ...env, VITE_EDUFLOW_BROWSER_FIRST: "true" })).toThrow();
    expect(planCPreview({ ...env, VITE_EDUFLOW_BROWSER_FIRST: "true", VITE_EDUFLOW_BROWSER_RUNTIME: "true" })).toBe(true);
  });
});
