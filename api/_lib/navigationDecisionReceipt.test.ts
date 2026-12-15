import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { recordNavigationDecision } from "./navigationDecision";

const input = { user_id: "student", course_id: "course", policy_version: "policy", input_hash: "hash", path: ["node"] };
const receipt = { id: "decision", decided_at: "2026-01-02T00:00:00Z" };

function fixture(responses: Array<{ status?: number; body: unknown }>) {
  const methods: string[] = [];
  const server = createClient("https://example.invalid", "test-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async (url, init) => {
      const method = init?.method ?? "GET";
      methods.push(method);
      const params = new URL(String(url)).searchParams;
      expect(params.get("select")).toBe("id,decided_at");
      if (method === "GET") {
        for (const key of ["user_id", "course_id", "policy_version", "input_hash"] as const)
          expect(params.get(key)).toBe("eq." + input[key]);
      } else {
        expect(params.get("on_conflict")).toBe("user_id,course_id,policy_version,input_hash");
        expect(new Headers(init?.headers).get("prefer")).toContain("resolution=ignore-duplicates");
        expect(JSON.parse(String(init?.body))).toEqual(input);
      }
      const result = responses.shift();
      if (!result) throw new Error("Unexpected request");
      return Response.json(result.body, { status: result.status ?? 200 });
    } },
  });
  return { server, methods };
}

describe("immutable navigation decision receipts", () => {
  it("reads an existing decision without serializing its training snapshot to a POST", async () => {
    const { server, methods } = fixture([{ body: [receipt] }]);
    expect(await recordNavigationDecision(server, input)).toEqual(receipt);
    expect(methods).toEqual(["GET"]);
  });
  it("returns the database identity and timestamp from the first insertion", async () => {
    const { server, methods } = fixture([{ body: [] }, { status: 201, body: [receipt] }]);
    expect(await recordNavigationDecision(server, input)).toEqual(receipt);
    expect(methods).toEqual(["GET", "POST"]);
  });
  it("reads the winning insert after a concurrent conflict", async () => {
    const { server, methods } = fixture([{ body: [] }, { status: 201, body: [] }, { body: receipt }]);
    expect(await recordNavigationDecision(server, input)).toEqual(receipt);
    expect(methods).toEqual(["GET", "POST", "GET"]);
  });
  it("preserves lookup errors", async () => {
    const { server, methods } = fixture([{ status: 403, body: { code: "42501", message: "forbidden" } }]);
    await expect(recordNavigationDecision(server, input)).rejects.toThrow(/lookup/);
    expect(methods).toEqual(["GET"]);
  });
});
