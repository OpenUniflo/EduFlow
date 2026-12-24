import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { activateCourse, writeCourseMembership, requireCourseKnowledge, requirePublishedCourse } from "./courseMembership";

function client(input: { lifecycle?: string; classScoped?: boolean; covered?: boolean } = {}) {
  const upsert = vi.fn(async () => ({ data: null, error: null }));
  const fake = {
    from(table: string) {
      if (table === "user_course_states") return { upsert };
      const row = table === "courses" ? (input.lifecycle ? { id: "course", lifecycle: input.lifecycle, class_scoped: input.classScoped ?? false } : null) : (input.covered ? { id: "coverage" } : null);
      const chain = { eq: () => chain, limit: () => chain, maybeSingle: async () => ({ data: row, error: null }) };
      return { select: () => chain };
    }
  } as unknown as SupabaseClient;
  return { fake, upsert };
}

describe("Course membership server boundary", () => {
  it("accepts only published learner Courses", async () => {
    await expect(requirePublishedCourse(client({ lifecycle: "published" }).fake, "course")).resolves.toMatchObject({ id: "course" });
    await expect(requirePublishedCourse(client({ lifecycle: "draft" }).fake, "course")).rejects.toMatchObject({ status: 404 });
  });
  it("requires factual Course coverage before accepting a Knowledge context", async () => {
    await expect(requireCourseKnowledge(client({ lifecycle: "published", covered: true }).fake, "course", "knowledge")).resolves.toBeUndefined();
    await expect(requireCourseKnowledge(client({ lifecycle: "published", covered: false }).fake, "course", "knowledge")).rejects.toMatchObject({ status: 400 });
  });
  it("activates membership without deleting any progress row", async () => {
    const { fake, upsert } = client({ lifecycle: "published" });
    await activateCourse(fake, "user", "course");
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: "user", course_id: "course", is_active: true }));
  });
  it("rejects all membership changes when the course is no longer published", async () => {
    const operations = [
      (db: SupabaseClient) => activateCourse(db, "u", "c"),
      (db: SupabaseClient) => writeCourseMembership(db, "u", "c", "deactivate"),
      (db: SupabaseClient) => writeCourseMembership(db, "u", "c", "select"),
      (db: SupabaseClient) => writeCourseMembership(db, "u", "c", { action: "material" }),
    ];
    for (const operation of operations) {
      const { fake, upsert } = client({ lifecycle: "draft" });
      const result = operation(fake);
      await expect(result).rejects.toMatchObject({ status: 404, code: "published_course_not_found" });
      expect(upsert).not.toHaveBeenCalled();
      const scoped = client({ lifecycle: "draft", classScoped: true });
      await expect(operation(scoped.fake)).rejects.toMatchObject({ status: 404 });
      expect(scoped.upsert).not.toHaveBeenCalled();
    }
  });
  it("reports a change only for a new or resumed course selection", async () => {
    const scope = { user_id: "learner", course_id: "course" };
    for (const previous of [undefined, false, true]) {
      const rows = (changed: boolean) => ({ data: changed ? [{ course_id: "course" }] : [], error: null });
      const chain = {
        match: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
        select: vi.fn(async () => rows(previous === false)),
      };
      const upsert = vi.fn(() => ({ select: async () => rows(previous === undefined) }));
      const update = vi.fn(() => chain);
      const { fake } = client({ lifecycle: "published" });
      const db = { from: (table: string) => table === "user_course_states" ? { upsert, update } : fake.from(table) } as SupabaseClient;
      expect(await writeCourseMembership(db, "learner", "course", "select")).toBe(previous !== true);
      expect(upsert).toHaveBeenCalledWith({ ...scope, is_active: true, updated_at: expect.any(String) },
        { onConflict: "user_id,course_id", ignoreDuplicates: true });
      expect(update).toHaveBeenCalledTimes(previous === undefined ? 0 : 1);
      if (previous !== undefined) {
        expect(update).toHaveBeenCalledWith({ is_active: true, updated_at: expect.any(String) });
        expect(chain.match).toHaveBeenCalledWith(scope);
        expect(chain.eq).toHaveBeenCalledWith("is_active", false);
      }
    }
  });
  it("scopes exit to one membership without clearing the last material lesson", async () => {
    const { fake, upsert } = client({ lifecycle: "published" });
    const updatedAt = "2026-01-12T10:00:00.000Z";
    expect(await writeCourseMembership(fake, "learner", "course", {
      action: "material", recentLessonId: "lesson", updatedAt
    })).toBe(updatedAt);
    expect(upsert).toHaveBeenCalledWith({ user_id: "learner", course_id: "course", is_active: true,
      recent_lesson_id: "lesson", updated_at: updatedAt });
    const chain = { eq: vi.fn().mockReturnThis(), data: null, error: null };
    const update = vi.fn(() => chain);
    const db = { from: (table: string) => table === "user_course_states" ? { update } : fake.from(table) } as SupabaseClient;
    await writeCourseMembership(db, "learner", "course", "deactivate");
    expect(update).toHaveBeenCalledWith({ is_active: false, updated_at: expect.any(String) });
    expect(chain.eq.mock.calls).toEqual([["user_id", "learner"], ["course_id", "course"]]);
  });
});
