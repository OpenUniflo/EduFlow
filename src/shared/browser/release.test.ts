import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([
  [false, false, false],
  [false, true, false],
  [false, false, true],
  [false, true, true],
  [true, false, false],
])("selects catalog, assistant and workflow independently (%s, %s, %s)", async (offline, ai, workflow) => {
  vi.stubEnv("VITE_EDUFLOW_BROWSER_FIRST", String(offline));
  vi.stubEnv("VITE_EDUFLOW_BROWSER_AI", String(ai));
  vi.stubEnv("VITE_EDUFLOW_BROWSER_WORKFLOW", String(workflow));
  const release = await import("./release");
  expect(release.browserFirstRelease).toBe(offline);
  expect(release.browserAI).toBe(offline || ai);
  expect(release.browserWorkflow).toBe(offline || workflow);
  expect(release.browserModels).toBe(offline || ai || workflow);
});
