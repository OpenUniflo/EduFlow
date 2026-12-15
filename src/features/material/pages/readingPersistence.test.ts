import { expect, it, vi } from "vitest";
import { canPersistReading, scheduleReadingSave } from "./readingPersistence";

it("saves only published learning views, including legacy published courses", () => {
  expect(canPersistReading("draft", "learn", false, "real-id")).toBe(false);
  expect(canPersistReading("archived", "learn", false, "real-id")).toBe(false);
  expect(canPersistReading("published", "design", false, "real-id")).toBe(false);
  expect(canPersistReading("published", "learn", true, "real-id")).toBe(false);
  expect(canPersistReading("published", "learn", false, "draft-material-123")).toBe(false);
  expect(canPersistReading("published", "learn", false, "real-id")).toBe(true);
  expect(canPersistReading(undefined, "learn", false, "real-id")).toBe(true);
});
it("cancels old reader writes when the effect is disposed", () => {
  vi.useFakeTimers();
  try {
    const previous = vi.fn(), current = vi.fn();
    const dispose = scheduleReadingSave(previous, 350);
    vi.advanceTimersByTime(349);
    dispose();
    scheduleReadingSave(current, 350);
    vi.advanceTimersByTime(350);
    expect(previous).not.toHaveBeenCalled();
    expect(current).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});
