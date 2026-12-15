import { afterEach, expect, it, vi } from "vitest";
import { finishUpload } from "./workflowFiles";
const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/shared/api/apiClient", () => ({
  apiRequest: request,
  ApiRequestError: class extends Error {},
}));
vi.mock("@/shared/api/supabaseClient", () => ({ supabaseClient: {} }));
afterEach(() => {
  vi.useRealTimers();
  request.mockReset();
});
it("recovers only the server-checked original file when the scan reply stalls", async () => {
  vi.useFakeTimers();
  const file = {
    kind: "workflow-file",
    id: "one",
    sha256: "1".repeat(64),
    size: 10,
    mime: "text/plain",
    name: "sample.txt",
  };
  request
    .mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValueOnce({ file: null })
    .mockResolvedValueOnce({ file: { ...file, id: "wrong" } })
    .mockResolvedValueOnce({ file });
  const result = finishUpload(file.id, vi.fn());
  await vi.advanceTimersByTimeAsync(39001);
  expect(await result).toEqual(file);
  expect(
    request.mock.calls.map(([, options]) => JSON.parse(options.body).op),
  ).toEqual(["finish", "status", "status", "status"]);
  expect(vi.getTimerCount()).toBe(0);
});
it("stops polling if upload verification never returns", async () => {
  vi.useFakeTimers();
  request
    .mockResolvedValue({ file: null })
    .mockReturnValueOnce(new Promise(() => {}));
  const result = expect(finishUpload("two", vi.fn())).rejects.toThrow(
    "安全检查超时",
  );
  await vi.advanceTimersByTimeAsync(120001);
  await result;
  expect(vi.getTimerCount()).toBe(0);
});
