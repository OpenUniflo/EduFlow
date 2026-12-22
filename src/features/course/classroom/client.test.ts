// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { observeClasswork } from "./client";

it("rechecks access on restore, visible tabs and reconnect, and unsubscribes on account change", () => {
  const refresh = vi.fn();
  const stop = observeClasswork(refresh);
  const state = vi.spyOn(document, "visibilityState", "get");
  try {
    state.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new PageTransitionEvent("pageshow"));
    expect(refresh).not.toHaveBeenCalled();
    state.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    window.dispatchEvent(new Event("online"));
    expect(refresh).toHaveBeenCalledTimes(3);
  } finally {
    stop();
    state.mockRestore();
  }
  window.dispatchEvent(new Event("online"));
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  document.dispatchEvent(new Event("visibilitychange"));
  expect(refresh).toHaveBeenCalledTimes(3);
});
