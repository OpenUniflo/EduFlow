import { describe, expect, it } from "vitest";
import { allowsBrowserModelSync, deploymentFeatures, usesBrowserAI } from "../api/_lib/runtime";

describe("server model sync capability", () => {
  const key = { EDUFLOW_BROWSER_MODEL_STORAGE_KEY: "a1".repeat(32) };

  it("requires explicit hosted opt-in and a valid server key", () => {
    const hosted = { ...key, VITE_EDUFLOW_BROWSER_RUNTIME: "true", EDUFLOW_WORKFLOW_FILE_MODE: "local" };
    expect(usesBrowserAI(hosted)).toBe(true);
    expect(allowsBrowserModelSync(hosted)).toBe(false);
    const features = deploymentFeatures({ ...hosted, EDUFLOW_BROWSER_MODEL_SYNC: "1" });
    expect(features).toEqual({ browserModelSyncEnabled: true, workflowFileMode: "local", embeddingEnabled: false });
    for (const invalid of ["", "x".repeat(64), "1".repeat(63)]) {
      expect(allowsBrowserModelSync({ EDUFLOW_BROWSER_MODEL_SYNC: "1", EDUFLOW_BROWSER_MODEL_STORAGE_KEY: invalid })).toBe(false);
    }
  });

  it("preserves legacy AWS and permits an explicit override without changing browser AI", () => {
    const aws = { ...key, EDUFLOW_BROWSER_RUNTIME: "1" };
    expect(allowsBrowserModelSync(aws)).toBe(true);
    expect(allowsBrowserModelSync({ ...aws, EDUFLOW_BROWSER_MODEL_SYNC: "0" })).toBe(false);
    expect(usesBrowserAI({ ...key, EDUFLOW_BROWSER_MODEL_SYNC: "1" })).toBe(false);
  });
});
