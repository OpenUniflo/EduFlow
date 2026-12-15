import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { readPathCriterionMappings } from "./learningData.js";

describe("path criterion mappings", () => {
  it("preserves database order and repeated criterion IDs across pages of visible evidence", async () => {
    const offsets: string[] = [];
    const rows = Array.from({ length: 501 }, (_, index) => ({
      criterion_id: index === 500 ? "last" : "shared",
      step: { unit: { path_id: index === 1 ? "other" : "chosen" } },
    }));
    const client = createClient("https://example.invalid", "test-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (url) => {
        const query = new URL(String(url)).searchParams;
        expect(query.get("purpose")).toBe("eq.evidence");
        expect(query.get("criterion.status")).toBe("eq.active");
        expect(query.get("select")).toContain("micro_steps!inner(unit:micro_units!inner(path_id))");
        expect(query.get("order")).toBe("step_id.asc,criterion_id.asc,criterion_version.asc");
        const offset = query.get("offset") ?? "0";
        offsets.push(offset);
        return Response.json(rows.slice(Number(offset), Number(offset) + Number(query.get("limit"))));
      } },
    });
    const mappings = await readPathCriterionMappings(client, ["chosen", "absent", "chosen"]);
    expect(offsets).toEqual(["0", "500"]);
    expect([...mappings.keys()]).toEqual(["chosen"]);
    expect(mappings.get("chosen")).toEqual([...Array(499).fill("shared"), "last"]);
  });
});
