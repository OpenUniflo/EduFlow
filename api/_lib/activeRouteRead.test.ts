import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { readActiveVersion } from "./routePlanning.js";

function reader(data: unknown) {
  return createClient("https://example.invalid", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url) => {
      const q = new URL(String(url)).searchParams;
      expect(q.get("select")).toContain("!personal_course_routes_active_fk");
      for (const prefix of ["", "version."]) {
        expect(q.get(prefix + "user_id")).toBe("eq.owner");
        expect(q.get(prefix + "course_id")).toBe("eq.course");
      }
      return Response.json(data);
    } },
  });
}

describe("active route version lookup", () => {
  it("returns null for a route with no active pointer", async () => {
    await expect(readActiveVersion(reader([{ active_version_id: null, version: null }]), "owner", "course")).resolves.toBeNull();
    await expect(readActiveVersion(reader([]), "owner", "course")).resolves.toBeNull();
  });

  it("keeps the missing-version error when the pointer exists but its version is unavailable", async () => {
    await expect(readActiveVersion(reader([{ active_version_id: "v", version: null }]), "owner", "course")).rejects.toMatchObject({ code: "route_version_not_found" });
  });
});
