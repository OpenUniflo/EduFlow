import { expect, it, vi } from "vitest";
import { apiRequest } from "@/shared/api/apiClient";
import { fileUrl } from "./workflowFiles";

vi.mock("@/shared/api/apiClient", () => ({ apiRequest: vi.fn() }));
vi.mock("@/shared/api/supabaseClient", () => ({ supabaseUrl: "https://storage.example", supabaseClient: {} }));

it("uses only the configured Supabase workflow bucket for signed downloads", async () => {
  const file = { kind: "workflow-file" as const, id: "id", size: 1, name: "test.txt", sha256: "hash", mime: "text/plain" };
  const path = "/storage/v1/object/sign/workflow-files/id/hash?token=sample";
  vi.mocked(apiRequest).mockResolvedValueOnce({ url: path });
  await expect(fileUrl(file)).resolves.toBe("https://storage.example" + path);
  for (const url of ["//other.example" + path, "/other", "/storage/v1/object/sign/other/test"]) {
    vi.mocked(apiRequest).mockResolvedValueOnce({ url });
    await expect(fileUrl(file)).rejects.toThrow("文件下载地址无效");
  }
});
