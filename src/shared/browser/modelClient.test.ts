import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetBrowserModelKey, readBrowserModelConfiguration, readBrowserModelSettings, saveBrowserModelSettings } from "./modelClient";

const records = vi.hoisted(() => new Map<string, unknown>());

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
  records.clear();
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
