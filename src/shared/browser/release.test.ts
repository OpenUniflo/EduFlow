import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([[false, false], [false, true], [true, false], [true, true]])(
  "keeps catalog ownership independent of browser execution (%s, %s)", async (offline, runtime) => {
    vi.stubEnv("VITE_EDUFLOW_BROWSER_FIRST", String(offline));
    vi.stubEnv("VITE_EDUFLOW_BROWSER_RUNTIME", String(runtime));
    const release = await import("./release");
    expect(release.browserFirstRelease).toBe(offline);
    expect(release.browserAI).toBe(offline || runtime);
    expect(release.browserWorkflow).toBe(offline || runtime);
    expect(release.browserModels).toBe(offline || runtime);
  },
);
