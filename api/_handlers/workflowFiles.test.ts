import type { VercelRequest, VercelResponse } from "@vercel/node";
import { expect, it, vi } from "vitest";
import { createServerSupabase } from "../_lib/supabase";
import handler from "./workflowFiles";

vi.mock("../_lib/supabase.js", () => ({
  createUserSupabase: async () => ({ user: { id: "learner" } }),
  createServerSupabase: vi.fn(),
}));

it.each([
  { op: "start", name: "sample.txt", size: 10 },
  { op: "finish", id: "10000000-0000-4000-8000-000000000001" },
])("rejects $op before creating a storage client or writing records", async body => {
  const response = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
  await handler({ method: "POST", body } as VercelRequest, response as unknown as VercelResponse);
  expect(response.status).toHaveBeenCalledWith(403);
  expect(response.json).toHaveBeenCalledWith({ error: expect.objectContaining({ code: "workflow_upload_disabled" }) });
  expect(createServerSupabase).not.toHaveBeenCalled();
});
