import { describe, expect, it, vi } from "vitest";
import { acceptsRelease, releaseHeader, releaseKey, releaseToken } from "../../src/shared/releaseContract";
import { activeRelease } from "./http";
import { planCPreview } from "./planCPreview";
const target = "a".repeat(20);
const url = "https://" + target + ".supabase.co";
const preview = { EDUFLOW_PLAN_C_PREVIEW: target, VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "prototype",
  SUPABASE_URL: url, VITE_SUPABASE_URL: url };

describe("plan C release isolation", () => {
  it("suspends immediately and drains rejected release probes and paired responses without parsing them", async () => {
    const release = activeRelease(preview);
    const input = { courses: true, atlas: true, browserRuntime: false, device: false, endpoint: url };
    try {
      vi.stubGlobal("__EDUFLOW_RELEASE__", release);
      vi.stubGlobal("navigator", { onLine: true });
      vi.stubGlobal("location", new URL("https://app.invalid"));
      vi.stubGlobal("localStorage", { removeItem: vi.fn(), setItem: vi.fn() });
      for (const probe of [true, false]) {
        vi.resetModules();
        vi.stubGlobal("window", new EventTarget());
        vi.stubGlobal("document", new EventTarget());
        const { apiFetch, startRelease, ReleaseFailure } = await import("../../src/shared/api/releaseClient");
        const pause = vi.fn();
        const cancel = vi.fn();
        let finish!: () => void;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            finish = () => { controller.enqueue(new Uint8Array(129)); controller.close(); };
          },
          cancel,
        });
        const refused = new Response(body, { status: probe ? 503 : 409, headers: { [releaseHeader]: "incompatible" } });
        const parse = vi.spyOn(refused, "json");
        const request = vi.fn().mockResolvedValue(refused);
        vi.stubGlobal("fetch", request);
        if (!probe) {
          request.mockResolvedValueOnce(Response.json(release, { headers: { [releaseHeader]: releaseToken(release) } }));
          await startRelease(input, pause);
        }
        await expect(probe ? startRelease(input, pause) : apiFetch("/api/courses")).rejects.toBeInstanceOf(ReleaseFailure);
        expect(pause).toHaveBeenCalledOnce();
        await expect(apiFetch("/api/courses")).rejects.toBeInstanceOf(ReleaseFailure);
        expect(request).toHaveBeenCalledTimes(probe ? 1 : 2);
        expect(refused.bodyUsed).toBe(true);
        finish();
        await vi.waitFor(() => expect(body.locked).toBe(false));
        expect(cancel).not.toHaveBeenCalled();
        expect(parse).not.toHaveBeenCalled();
      }
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  it("keeps existing deployments unchanged unless explicitly enabled", () => {
    expect(planCPreview({})).toBe(false);
    expect(planCPreview(preview)).toBe(true);

    const revision = "b".repeat(40);
    const hosted = { VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main", VERCEL_GIT_COMMIT_SHA: revision,
      SUPABASE_URL: url, VITE_SUPABASE_URL: url };
    expect(planCPreview(hosted)).toBe(false);
    const enabled = { ...hosted, EDUFLOW_PLAN_C_RELEASE: "production:" + target, EDUFLOW_RELEASE_REVISION: revision };
    const current = activeRelease(enabled);
    expect(current).toMatchObject({ mode: "production", target, revision, courses: true, rules: "2.4" });
    expect(acceptsRelease(current, releaseToken(current))).toBe(true);
    expect(acceptsRelease(current, releaseKey(current))).toBe(false);
    expect(acceptsRelease(current, releaseToken({ ...current, revision: "c".repeat(40) }))).toBe(false);
    expect(acceptsRelease(current, releaseToken(activeRelease({ ...preview, VERCEL_GIT_COMMIT_SHA: revision })))).toBe(false);
    for (const invalid of [
      { EDUFLOW_PLAN_C_PREVIEW: target }, { EDUFLOW_PLAN_C_RELEASE: "isolated" },
      { EDUFLOW_PLAN_C_RELEASE: "production:" + target.slice(1) }, { VERCEL_ENV: "preview" },
      { VERCEL_GIT_COMMIT_REF: "prototype" }, { VERCEL_GIT_COMMIT_SHA: undefined },
      { EDUFLOW_RELEASE_REVISION: undefined }, { EDUFLOW_RELEASE_REVISION: "c".repeat(40) },
      { VERCEL_GIT_COMMIT_SHA: "wrong", EDUFLOW_RELEASE_REVISION: "wrong" },
      { SUPABASE_URL: url + ".invalid" }, { VITE_SUPABASE_URL: url + ".invalid" }
    ]) expect(() => planCPreview({ ...enabled, ...invalid })).toThrow();
  });
  it("enables the full course and atlas preview only for the exact additional branch and matching target", () => {
    const branch = { ...preview, VERCEL_GIT_COMMIT_REF: "frontend/ux-s2-prototype-v25" };
    expect(activeRelease(branch)).toEqual(activeRelease(preview));
    expect(activeRelease(branch)).toMatchObject({ mode: "preview", courses: true, atlas: true, rules: "2.4" });
    expect(planCPreview({ ...branch, EDUFLOW_PLAN_C_PREVIEW: undefined })).toBe(false);
    expect(() => activeRelease({ ...branch, VERCEL_GIT_COMMIT_REF: branch.VERCEL_GIT_COMMIT_REF + "-copy" })).toThrow();
    expect(() => activeRelease({ ...branch, VERCEL_ENV: "production" })).toThrow();
    expect(() => activeRelease({ ...branch, VITE_SUPABASE_URL: "https://example.invalid" })).toThrow();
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
