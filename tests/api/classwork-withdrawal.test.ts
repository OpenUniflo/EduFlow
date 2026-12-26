import type { VercelRequest, VercelResponse } from "@vercel/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

const createUserSupabase = vi.hoisted(() => vi.fn());
const createServerSupabase = vi.hoisted(() => vi.fn());
vi.mock("../../api/_lib/supabase.js", () => ({ createUserSupabase, createServerSupabase }));

import handler from "../../api/_handlers/classwork";

type Row = Record<string, unknown>;
function responseRecorder() {
  let statusCode = 0;
  let body: unknown;
  const response = {
    status(code: number) { statusCode = code; return response; },
    json(value: unknown) { body = value; return response; },
    setHeader: vi.fn(),
  } as unknown as VercelResponse;
  return { response, statusCode: () => statusCode, body: () => body };
}

function serverFor(options: {
  submission?: Row | null;
  delivery?: Row | null;
  release?: Row | null;
  member?: Row | null;
  teacher?: Row | null;
  rpc?: ReturnType<typeof vi.fn>;
}) {
  const rows: Record<string, Row | null | undefined> = {
    class_task_submissions: options.submission,
    class_task_deliveries: options.delivery,
    visible_class_deliveries: options.delivery,
    class_task_releases: options.release,
    teaching_class_members: options.member,
    teaching_classes: options.teacher,
    profiles: { role: "teacher" },
  };
  const rpc = options.rpc ?? vi.fn();
  return {
    rpc,
    from(table: string) {
      let selected = rows[table] ?? null;
      const value = () => ({ data: selected, error: null });
      const builder = {
        select: () => builder,
        eq: (key: string, expected: unknown) => {
          if (selected && (key in selected || table === "teaching_class_members") && selected[key] !== expected) selected = null;
          return builder;
        },
        in: () => builder,
        order: () => builder,
        range: async (from:number,to:number) => ({data:(selected?[selected]:[]).slice(from,to+1),error:null}),
        update: () => builder,
        insert: () => builder,
        maybeSingle: async () => value(),
        single: async () => value(),
      };
      return builder;
    },
  };
}

const submissionId = "11111111-1111-4111-8111-111111111111";
const deliveryId = "22222222-2222-4222-8222-222222222222";
const submission = { id: submissionId, delivery_id: deliveryId, status:"submitted" };
const delivery = { id: deliveryId, student_id: "student", release_id: "release-1", started_at: "2026-12-10T00:00:00Z", profiles: { display_name: "Student" } };
const release = { id: "release-1", class_id: "class-1", course_id: "course-1", round_id: "round-1", draft_revision: 2, requirements: { title:"Original", acceptanceCriteria: ["Criterion"] } };

async function withdraw(body: Row, options: Parameters<typeof serverFor>[0] = {}) {
  const rpc = options.rpc ?? vi.fn().mockResolvedValue({ data: [{ already_withdrawn: false, restored_status: "needs_revision" }], error: null });
  createServerSupabase.mockReturnValue(serverFor({ submission, delivery, release, member: { class_id: "class-1", student_id: "student" }, ...options, rpc }));
  const recorder = responseRecorder();
  await handler({ method: "POST", query: { action: "withdraw" }, body } as unknown as VercelRequest, recorder.response);
  return { ...recorder, rpc };
}

async function review(body: Row, options: Parameters<typeof serverFor>[0] = {}) {
  const rpc = options.rpc ?? vi.fn().mockResolvedValue({
    data: [{ submission_id: submissionId, submission_status: "accepted", submission_feedback: "Good" }], error: null,
  });
  createServerSupabase.mockReturnValue(serverFor({ submission, delivery, release, teacher: { id: "class-1" }, ...options, rpc }));
  const recorder = responseRecorder();
  await handler({ method: "POST", query: { action: "review", id: submissionId }, body } as unknown as VercelRequest, recorder.response);
  return { ...recorder, rpc };
}

describe("classwork submission withdrawal", () => {
  beforeEach(() => {
    createUserSupabase.mockReset();
    createServerSupabase.mockReset();
    createUserSupabase.mockResolvedValue({ user: { id: "student" } });
  });

  it("lets the authenticated owner withdraw a historical evaluated submission", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [{ already_withdrawn: false, restored_status: "accepted" }], error: null });
    const result = await withdraw({ id: submissionId, source: "panel" }, { submission: { ...submission, status: "accepted" }, rpc });
    expect(result.statusCode()).toBe(200);
    expect(result.body()).toMatchObject({ withdrawn: true, submissionId, alreadyWithdrawn: false, restoredStatus: "accepted" });
    expect(rpc).toHaveBeenCalledWith("withdraw_class_submission", { p_actor: "student", p_submission: submissionId, p_source: "panel" });
  });

  it("is idempotent on a repeated withdrawal", async () => {
    const result = await withdraw({ id: submissionId }, {
      rpc: vi.fn().mockResolvedValue({ data: [{ already_withdrawn: true, restored_status: null }], error: null }),
    });
    expect(result.statusCode()).toBe(200);
    expect(result.body()).toMatchObject({ withdrawn: true, alreadyWithdrawn: true, restoredStatus: null });
  });

  it("hides a submission outside the learner's own delivery", async () => {
    const rpc = vi.fn();
    const result = await withdraw({ id: submissionId }, { delivery: { ...delivery, student_id: "other" }, rpc });
    expect(result.statusCode()).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects another student's membership for the same class", async () => {
    const result = await withdraw({ id: submissionId }, { member: { class_id: "class-1", student_id: "other" } });
    expect(result.statusCode()).toBe(404);
    expect(result.rpc).not.toHaveBeenCalled();
  });

  it("rejects withdrawal without current class membership", async () => {
    const rpc = vi.fn();
    const result = await withdraw({ id: submissionId }, { member: null, rpc });
    expect(result.statusCode()).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("classwork review versus withdrawal", () => {
  beforeEach(() => {
    createUserSupabase.mockReset();
    createServerSupabase.mockReset();
    createUserSupabase.mockResolvedValue({ user: { id: "teacher" } });
  });

  it("does not let a late review attach itself to a withdrawn submission", async () => {
    const result = await review({ status: "accepted", feedback: "Late", criteria: [] }, {
      rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "23514", message: "class_submission_withdrawn" } }),
    });
    expect(result.statusCode()).toBe(409);
    expect(result.body()).toMatchObject({ error: { code: "submission_withdrawn" } });
  });

  it("does not let a non-owner teacher review another class submission", async () => {
    const rpc = vi.fn();
    const result = await review({ status: "accepted", feedback: "Review", criteria: [] }, { teacher: null, rpc });
    expect(result.statusCode()).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("keeps a submission with no original criterion read-only", async () => {
    const result=await review({ status:"accepted",feedback:"Review",criteria:[] },{
      release:{...release,requirements:{title:"Original"}},
    });
    expect(result.statusCode()).toBe(409);
    expect(result.body()).toMatchObject({error:{code:"missing_review_basis"}});
    expect(result.rpc).not.toHaveBeenCalled();
  });

  it("returns the saved receipt after a successful review", async () => {
    const result = await review({ status: "accepted", feedback: "Good", criteria: [{ index: 0, result: "达到", note: "Checked" }] });
    expect(result.statusCode()).toBe(200);
    expect(result.body()).toMatchObject({
      saved: true,
      receipt: { id: submissionId, status: "accepted", feedback: "Good" },
    });
    expect(result.rpc).toHaveBeenCalledWith("review_class_submission", expect.objectContaining({
      p_actor: "teacher", p_submission: submissionId, p_status: "accepted",
    }));
    const args = result.rpc.mock.calls[0][1] as { p_feedback: string };
    expect(args.p_feedback).toContain("Criterion · 达到 · Checked");
  });
});
