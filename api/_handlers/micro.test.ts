import { releaseHeaders } from "../_lib/http.js";
import { expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import handler from "./micro";

const session = vi.hoisted(() => vi.fn());
vi.mock("../_lib/supabase.js", () => ({ createOptionalUserSupabase: session }));
vi.mock("../_lib/planCPreview.js", () => ({ planCPreview: () => false }));

it.each([false, true])(
  "reads the complete visible Micro catalog or fails closed on late errors (failure %s)",
  async (fail) => {
    const pages: Record<string, number[]> = {};
    function from(table: string) {
      const order: string[] = [];
      const query = {
        select: () => query,
        eq: () => query,
        order: (key: string) => {
          order.push(key);
          return query;
        },
        range: async (start: number, end: number) => {
          expect(order.length).toBeGreaterThan(0);
          (pages[table] ??= []).push(start);
          if (fail && table === "micro_steps" && start === 1000)
            return { data: null, error: { code: "late_page" } };
          return {
            data: Array.from(
              { length: Math.min(1001 - start, end - start + 1) },
              (_, offset) => {
                const id = String(start + offset);
                return {
                  id,
                  path_id: id,
                  unit_id: id,
                  course_id: "ref" + id,
                  position: 1,
                  revision: 1,
                };
              },
            ),
            error: null,
          };
        },
      };
      return query;
    }
    session.mockResolvedValue({ client: { from }, user: { id: "student" } });
    const status = vi.fn().mockReturnThis(),
      json = vi.fn();
    await handler(
      { method: "GET", query: {}, headers: releaseHeaders() } as VercelRequest,
      { status, json, setHeader: vi.fn() } as unknown as VercelResponse,
    );
    expect(status).toHaveBeenCalledWith(fail ? 500 : 200);
    const response = json.mock.calls[0][0];
    if (fail) {
      expect(response.error.code).toBe("late_page");
      expect(response.paths).toBeUndefined();
      return;
    }
    expect(Object.keys(pages)).toHaveLength(6);
    for (const starts of Object.values(pages))
      expect(starts).toEqual([0, 500, 1000]);
    expect(response.paths).toHaveLength(1001);
    expect(response.paths[1000]).toMatchObject({
      id: "1000",
      referenceCourseIds: ["ref1000"],
      units: [{ id: "1000", steps: [{ id: "1000" }] }],
    });
    expect(response.pathProgress[1000].pathId).toBe("1000");
    expect(response.unitProgress[1000].unitId).toBe("1000");
  },
);
