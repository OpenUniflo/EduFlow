import { beforeEach, describe, expect, it, vi } from "vitest";
import { deployment, hydrateFeatures } from "./deploymentFeatures";
import { forgetBrowserModelKey, readBrowserModelCopies, readBrowserModelConfiguration, readBrowserModelSettings, saveBrowserModelSettings, saveCloudBrowserModelConfiguration, removeCloudBrowserModelConfiguration, selectBrowserModelSource, BrowserModelCloudUnavailable } from "./modelClient";

const records = vi.hoisted(() => new Map<string, unknown>());
const runtime = vi.hoisted(() => ({ browserFirst: false, hosted: false, request: vi.fn() }));
vi.mock("./release", () => ({ get browserRuntime() { return runtime.browserFirst || runtime.hosted; }, get browserModels() { return runtime.browserFirst || runtime.hosted; }, get browserFirstRelease() { return runtime.browserFirst; } }));
vi.mock("../api/apiClient", async (original) => ({
  ...await original<typeof import("../api/apiClient")>(),
  apiRequest: runtime.request,
}));

vi.mock("./accountStore", () => ({
  readAccountData: async (accountId: string, category: string) => records.get(JSON.stringify([accountId, category])),
  updateAccountData: async (accountId: string, category: string, update: (current: unknown) => unknown) => {
    const id = JSON.stringify([accountId, category]);
    const value = update(records.get(id));
    records.set(id, value);
    return value;
  },
}));

const settings = { endpoint: "https://models.example.test/v1", model: "example-model" };

beforeEach(() => {
  hydrateFeatures();
  records.clear();
  runtime.browserFirst = false;
  runtime.hosted = false;
  runtime.request.mockReset();
  forgetBrowserModelKey();
});

describe("browser model credentials", () => {
  it("keeps existing settings and uses the session only by default", async () => {
    records.set(JSON.stringify(["learner", "model-settings"]), settings);
    expect(await readBrowserModelConfiguration("learner")).toEqual({ ...settings, key: "", rememberKey: false });

    await saveBrowserModelSettings("learner", { ...settings, key: "session-test-key" });
    expect(await readBrowserModelConfiguration("learner")).toMatchObject({ key: "session-test-key", rememberKey: false });
    expect(records.get(JSON.stringify(["learner", "model-settings"]))).toEqual(settings);

    forgetBrowserModelKey();
    expect(await readBrowserModelConfiguration("learner")).toEqual({ ...settings, key: "", rememberKey: false });
  });

  it("persists a remembered key for its account and keeps settings reads free of credentials", async () => {
    await saveBrowserModelSettings("learner", { ...settings, key: "remembered-test-key", rememberKey: true });
    await saveBrowserModelSettings("other", { ...settings, key: "" });
    forgetBrowserModelKey();

    expect(await readBrowserModelSettings("learner")).toEqual(settings);
    expect(await readBrowserModelConfiguration("learner")).toEqual({ ...settings, key: "remembered-test-key", rememberKey: true });
    expect(await readBrowserModelConfiguration("other")).toEqual({ ...settings, key: "", rememberKey: false });
  });

  it("removes the saved copy when opting out and updates the endpoint together with its key", async () => {
    await saveBrowserModelSettings("learner", { ...settings, key: "old-test-key", rememberKey: true });
    const next = { ...settings, endpoint: "https://other-models.example.test/v1" };
    await saveBrowserModelSettings("learner", { ...next, key: "new-test-key", rememberKey: true });
    expect(await readBrowserModelConfiguration("learner")).toEqual({ ...next, key: "new-test-key", rememberKey: true });

    await saveBrowserModelSettings("learner", { ...next, key: "new-test-key", rememberKey: false });
    expect(await readBrowserModelConfiguration("learner")).toMatchObject({ key: "new-test-key", rememberKey: false });
    expect(records.get(JSON.stringify(["learner", "model-settings"]))).toEqual(next);

    await saveBrowserModelSettings("learner", { ...next, key: "", rememberKey: true });
    expect(await readBrowserModelConfiguration("learner")).toEqual({ ...next, key: "", rememberKey: false });
  });
});

describe("model source preference", () => {
  const cloud = { ...settings, model: "cloud-model", key: "cloud-test-key" };

  beforeEach(() => { runtime.browserFirst = true; deployment.browserModelSyncEnabled = true; });

  it("uses the cloud copy on a clean browser and ahead of a local copy by default", async () => {
    runtime.request.mockResolvedValue({ configuration: cloud });
    expect(await readBrowserModelConfiguration("learner")).toEqual({ ...cloud, cloudSync: true });
    await saveBrowserModelSettings("learner", { ...settings, key: "local-test-key", rememberKey: true });
    expect(await readBrowserModelConfiguration("learner")).toEqual({ ...cloud, cloudSync: true });
  });

  it("uses the local copy when cloud is absent or the user explicitly switches", async () => {
    await saveBrowserModelSettings("learner", { ...settings, key: "local-test-key", rememberKey: true });
    runtime.request.mockResolvedValue({ configuration: null });
    expect(await readBrowserModelConfiguration("learner")).toMatchObject({ model: settings.model });

    forgetBrowserModelKey();
    runtime.request.mockClear();
    runtime.request.mockResolvedValue({ configuration: cloud });
    await selectBrowserModelSource("learner", "local");
    expect(await readBrowserModelConfiguration("learner")).toMatchObject({ model: settings.model });
    expect(runtime.request).not.toHaveBeenCalled();
    await selectBrowserModelSource("learner", "cloud");
    expect(await readBrowserModelConfiguration("learner")).toEqual({ ...cloud, cloudSync: true });
  });

  it("distinguishes a missing configuration from an unavailable cloud connection", async () => {
    runtime.request.mockResolvedValue({ configuration: null });
    expect(await readBrowserModelConfiguration("learner")).toBeUndefined();

    forgetBrowserModelKey();
    runtime.request.mockRejectedValue(new Error("network error"));
    await saveBrowserModelSettings("learner", { ...settings, key: "local-test-key", rememberKey: true });
    await expect(readBrowserModelConfiguration("learner")).rejects.toBeInstanceOf(BrowserModelCloudUnavailable);
  });
});

it("keeps hosted personal model keys out of the business API and other accounts", async () => {
  runtime.hosted = true;
  await saveBrowserModelSettings("owner", { ...settings, key: "temporary-test-key" });
  expect(await readBrowserModelCopies("owner")).toMatchObject({ source: "local", cloudUnavailable: false });
  expect(await readBrowserModelConfiguration("owner")).toMatchObject({ key: "temporary-test-key" });
  expect(await readBrowserModelConfiguration("other")).toBeUndefined();
  forgetBrowserModelKey();
  expect(await readBrowserModelConfiguration("owner")).toMatchObject({ key: "" });
  expect(runtime.request).not.toHaveBeenCalled();
});

describe("hosted model sync", () => {
  const cloud = { ...settings, key: "qa-only" };
  beforeEach(() => {
    runtime.hosted = true;
    hydrateFeatures({ embeddingEnabled: false, workflowFileMode: "local", browserModelSyncEnabled: true });
  });

  it("reads an account-bound copy on a fresh device without offline content or a local write", async () => {
    runtime.request.mockResolvedValueOnce({ configuration: cloud }).mockResolvedValueOnce({ configuration: null });
    expect(await readBrowserModelConfiguration("student")).toMatchObject({ ...cloud, cloudSync: true });
    expect(await readBrowserModelConfiguration("other")).toBeUndefined();
    expect(runtime.request.mock.calls[0][1].headers["X-EduFlow-Account"]).toBe("student");
    expect(records.size).toBe(0);
    expect(deployment.workflowFileMode).toBe("local");
    expect(runtime.browserFirst).toBe(false);
  });

  it("respects local preference, updates and deletes the cloud copy, and clears it on logout", async () => {
    await saveBrowserModelSettings("student", { ...settings, key: "device" });
    await selectBrowserModelSource("student", "local");
    await saveCloudBrowserModelConfiguration("student", cloud);
    expect(await readBrowserModelConfiguration("student")).toMatchObject({ key: "device" });
    await selectBrowserModelSource("student", "cloud");
    expect(await readBrowserModelConfiguration("student")).toMatchObject({ key: cloud.key });
    forgetBrowserModelKey("student");
    runtime.request.mockResolvedValueOnce({ configuration: { ...cloud, key: "rotated" } });
    expect(await readBrowserModelConfiguration("student")).toMatchObject({ key: "rotated" });
    await removeCloudBrowserModelConfiguration("student");
    expect((await readBrowserModelCopies("student")).cloud).toBeUndefined();
    expect(runtime.request.mock.calls.map(c => c[1].method ?? "GET")).toEqual(["PUT", "GET", "DELETE"]);
  });

  it("does not contact the cloud when the capability is missing or disabled", async () => {
    hydrateFeatures({ embeddingEnabled: false, workflowFileMode: "local" });
    await expect(saveCloudBrowserModelConfiguration("student", cloud)).rejects.toThrow(BrowserModelCloudUnavailable);
    await expect(removeCloudBrowserModelConfiguration("student")).rejects.toThrow(BrowserModelCloudUnavailable);
    expect(await readBrowserModelConfiguration("student")).toBeUndefined();
    expect(runtime.request).not.toHaveBeenCalled();
  });
});
