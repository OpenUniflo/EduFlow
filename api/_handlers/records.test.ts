import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "../_lib/http.js";
import { parseRecordsQuery, readRecords } from "./records";
import { mapClassSubmissionEvents } from "./recordsClassReceipts";
import { buildRecordsCsv } from "../../src/features/records/recordsFormat";

type Row = Record<string, unknown>;

function readPath(row: Row, path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => value && typeof value === "object" ? (value as Row)[key] : undefined, row);
}

function fakeClient(tables: Record<string, Row[]>): SupabaseClient {
  function from(table: string) {
    let rows = [...(tables[table] ?? [])];
    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => { rows = rows.filter((row) => readPath(row, column) === value); return builder; },
      is: (column: string, value: unknown) => { rows = rows.filter((row) => value === null ? readPath(row, column) == null : readPath(row, column) === value); return builder; },
      in: (column: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(readPath(row, column))); return builder; },
      order: () => builder,
      range: (fromIndex: number, toIndex: number) => Promise.resolve({ data: rows.slice(fromIndex, toIndex + 1), error: null }),
      then: (resolve: (value: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve)
    };
    return builder;
  }
  return { from } as unknown as SupabaseClient;
}

vi.mock("../_lib/supabase.js", () => ({
  createServerSupabase: () => ({
    rpc(name: string, args: Row) {
      if (name === "owner_attempt_locations") {
        expect(args).toEqual({ p_actor: "student", p_attempts: ["student-attempt"] });
        return fakeClient({ locations: [{ attempt_id: "student-attempt", revision: "release-1", assignment_title: "Frozen practice" }] }).from("locations");
      }
      if (name === "platform_reading_results" || name === "platform_grant_times") {
        expect(args).toEqual({ p_actor: expect.stringMatching(/^(admin|student)$/), p_course: null });
        return fakeClient({}).from(name);
      }
      throw new Error("Unexpected records RPC " + name);
    }
  })
}));

const NOW = "2026-11-02T12:00:00.000Z";

function classClient(rows: Row[]): SupabaseClient {
  return fakeClient({ class_task_submissions: rows });
}

function classReceipt(
  id: string,
  studentId: string,
  overrides: Record<string, unknown> = {}
): Row {
  return {
    id,
    created_at: "2026-11-01T05:00:00.000Z",
    status: "submitted",
    withdrawn_at: null,
    withdrawal_source: null,
    w0id: "w1",
    w0name: "Frozen Work",
    w0revision: "3",
    w0run: "run-" + id,
    w0case: "case-1",
    delivery: {
      id: "delivery-mine",
      student_id: studentId,
      release: {
        class_id: "class-1",
        course_id: "c3",
        task_id: "a3",
        draft_revision: 3,
        title: "Same Class Task",
        course: "Class Course",
        teaching_classes: { name: "Class A" }
      }
    },
    ...overrides
  };
}

function legacyClassClient(rows: Row[]): SupabaseClient {
  return {
    from(table: string) {
      if (table !== "class_task_submissions") return fakeClient({}).from(table);
      let selection = "";
      let filtered = [...rows];
      const builder = {
        select: (value: string) => { selection = value; return builder; },
        eq: (column: string, value: unknown) => { filtered = filtered.filter((row) => readPath(row, column) === value); return builder; },
        order: () => builder,
        range: (fromIndex: number, toIndex: number) => {
          if (selection.includes("withdrawn_at")) {
            return Promise.resolve({ data: null, error: { code: "42703", message: "column does not exist" } });
          }
          return Promise.resolve({ data: filtered.slice(fromIndex, toIndex + 1), error: null });
        }
      };
      return builder;
    }
  } as unknown as SupabaseClient;
}

function fixture() {
  return {
    knowledge_evidence: [
      { id: "admin-micro", user_id: "admin", node_id: "k1", event_type: "micro_path_completed", source_entity_id: "p1", context: { pathId: "p1", courseId: "c1" }, occurred_at: "2026-11-01T01:00:00.000Z" },
      { id: "student-micro", user_id: "student", node_id: "k2", event_type: "micro_path_completed", source_entity_id: "p2", context: { pathId: "p2", courseId: "c2" }, occurred_at: "2026-11-01T02:00:00.000Z" }
    ],
    learning_attempts: [
      { id: "student-attempt", user_id: "student", course_id: "c2", assignment_id: "a2", attempt_number: 1, response: { kind: "code", submissionMode: "conversation" }, submitted_at: "2026-11-01T03:00:00.000Z" }
    ],
    performance_results: [
      { id: "student-result", user_id: "student", attempt_id: "student-attempt", course_id: "c2", assignment_id: "a2", version: 1, outcome: "passed", score: 1, feedback: { message: "Accepted" }, evaluator_kind: "manual", evaluated_at: "2026-11-01T04:00:00.000Z" }
    ],
    personal_course_route_versions: [
      { id: "admin-route", user_id: "admin", course_id: "c1", version_number: 1, source: "initial", include_node_ids: [], exclude_node_ids: [], created_at: "2026-10-30T01:00:00.000Z" },
      { id: "student-route", user_id: "student", course_id: "c2", version_number: 1, source: "initial", include_node_ids: [], exclude_node_ids: [], created_at: "2026-10-30T02:00:00.000Z" }
    ],
    courses: [{ id: "c1", title: "Admin Course" }, { id: "c2", title: "Student Course" }],
    knowledge_nodes: [{ id: "k1", title: "Admin Knowledge" }, { id: "k2", title: "Student Knowledge" }],
    course_assignments: [{ course_id: "c2", id: "a2", title: "Student Practice" }],
    curriculum_coverages: [],
    curriculum_lessons: [],
    curriculum_chapters: [],
    assignment_coverages: [],
    micro_learning_paths: [
      { id: "p1", knowledge_id: "k1", course_id: "c1", scope: "course", mode: "learn", status: "published", title: "Admin Path", estimated_minutes: 5 },
      { id: "p2", knowledge_id: "k2", course_id: "c2", scope: "course", mode: "learn", status: "published", title: "Student Path", estimated_minutes: 5 }
    ]
  };
}

describe("records API ownership and validation", () => {
  it("returns only the token user's own events even when the table contains another learner", async () => {
    const client = fakeClient(fixture());
    const admin = await readRecords(client, "admin", { types: [], courseId: null, range: "all", limit: 20, cursor: null, timeZone: "Asia/Shanghai", now: NOW });
    expect(admin.events.map((event) => event.id).sort()).toEqual(["micro:admin-micro", "route:admin-route"].sort());
    expect(admin.resultTotal).toBe(2);
    expect(admin.events.every((event) => !event.id.includes("student"))).toBe(true);

    const student = await readRecords(client, "student", { types: [], courseId: null, range: "all", limit: 20, cursor: null, timeZone: "Asia/Shanghai", now: NOW });
    expect(student.events.map((event) => event.id).sort()).toEqual(["evaluation:student-result", "micro:student-micro", "practice:student-attempt", "route:student-route"].sort());
    expect(student.resultTotal).toBe(4);
    expect(student.events.every((event) => !event.id.includes("admin"))).toBe(true);
    const evaluation = student.events.find((event) => event.type === "evaluation");
    expect(evaluation?.feedback).toEqual({ summary: "老师验收通过", items: [] });
    expect(JSON.stringify(student.events)).not.toContain("Accepted");
  });

  it("counts types before the type filter and paginates with the returned cursor", async () => {
    const client = fakeClient(fixture());
    const first = await readRecords(client, "student", { types: ["micro", "practice"], courseId: null, range: "all", limit: 1, cursor: null, timeZone: "Asia/Shanghai", now: NOW });
    expect(first.counts.total).toBe(4);
    expect(first.counts.byType).toEqual({ micro: 1, reading: 0, practice: 1, evaluation: 1, route: 1 });
    expect(first.resultTotal).toBe(2);
    expect(first.events).toHaveLength(1);
    expect(first.hasMore).toBe(true);
    const second = await readRecords(client, "student", { types: ["micro", "practice"], courseId: null, range: "all", limit: 1, cursor: first.nextCursor, timeZone: "Asia/Shanghai", now: NOW });
    expect(second.events).toHaveLength(1);
    expect(second.events[0].id).not.toBe(first.events[0].id);
    expect(second.hasMore).toBe(false);
  });

  it("keeps the original evidence and Micro link after its path moves to a shared knowledge node", async () => {
    const data = fixture();
    data.micro_learning_paths[1].knowledge_id = "shared";
    const student = await readRecords(fakeClient(data), "student", { types: ["micro"], courseId: "c2", range: "all", limit: 20, cursor: null, timeZone: "Asia/Shanghai", now: NOW });
    expect(student.events).toHaveLength(1);
    expect(student.events[0]).toMatchObject({ id: "micro:student-micro", status: "learned", meta: { estimatedMinutes: 5 } });
    expect(student.events[0].links).toContainEqual({ kind: "micro", label: "打开小练习", to: "/learn/micro/k2?courseId=c2&pathId=p2" });
  });

  it("parses valid filters and rejects invalid input", () => {
    expect(parseRecordsQuery({ types: "evaluation,micro", range: "last30", limit: "10", tz: "UTC" })).toMatchObject({
      types: ["micro", "evaluation"],
      range: "last30",
      limit: 10,
      timeZone: "UTC"
    });
    expect(() => parseRecordsQuery({ types: "invented" })).toThrow(ApiError);
    expect(() => parseRecordsQuery({ range: "year" })).toThrow(ApiError);
    expect(() => parseRecordsQuery({ limit: 0 })).toThrow(ApiError);
    expect(() => parseRecordsQuery({ tz: "Mars/Olympus" })).toThrow(ApiError);
    expect(() => parseRecordsQuery({ cursor: "bad" })).toThrow(ApiError);
  });
});

describe("records class submission projection", () => {
  it("joins only the learner's own receipts into the same ordered event stream", async () => {
    const classRows = classClient([
      classReceipt("receipt-1", "student", { created_at: "2026-11-01T05:00:00.000Z", status: "accepted" }),
      classReceipt("receipt-2", "student", { created_at: "2026-11-01T06:00:00.000Z", status: "submitted" }),
      classReceipt("receipt-other", "other", { created_at: "2026-11-01T07:00:00.000Z", status: "accepted" })
    ]);
    const result = await readRecords(fakeClient(fixture()), "student", {
      types: [], courseId: null, range: "all", limit: 20, cursor: null, timeZone: "Asia/Shanghai", now: NOW
    }, undefined, classRows);

    const classEvents = result.events.filter((event) => event.id.startsWith("classwork:"));
    expect(classEvents.map((event) => event.id).sort()).toEqual(["classwork:receipt-1", "classwork:receipt-2"]);
    expect(classEvents.every((event) => event.type === "practice")).toBe(true);
    expect(classEvents.map((event) => event.status)).toEqual(["pending", "passed"]);
    expect(classEvents[0]).toMatchObject({
      title: "Same Class Task",
      courseTitle: "Class Course",
      courseId: "c3",
      meta: { className: "Class A", taskRevision: 3, attemptNumber: 2 }
    });
    expect(classEvents.find((event) => event.id === "classwork:receipt-1")?.links[0]).toEqual({
      kind: "workflow",
      label: "查看冻结提交",
      to: "/works/w1?submission=receipt-1&run=run-receipt-1",
      state: { receiptOrigin: "records" }
    });
    expect(result.events.some((event) => event.id.includes("other"))).toBe(false);
    expect(result.resultTotal).toBe(6);
    expect(result.counts.byType).toEqual({ micro: 1, reading: 0, practice: 3, evaluation: 1, route: 1 });
    expect(result.summary.totalActivities).toBe(6);
    expect(result.summary.days).toHaveLength(53 * 7);
    expect(result.summary.days.find((day) => day.date === "2026-11-01")?.count).toBe(5);
    expect(result.courses.find((course) => course.id === "c3")?.count).toBe(2);

    const csv = buildRecordsCsv(result.events, "Asia/Shanghai", new Date(NOW));
    expect(csv.rowCount).toBe(6);
    expect(csv.columnCount).toBe(11);
    expect(csv.content).toContain("Same Class Task");
    expect(csv.content).toContain("Class Course · Class A");
    expect(csv.content).toContain("查看冻结提交 /works/w1?submission=receipt-1&run=run-receipt-1");
  });

  it("filters, counts and paginates merged class events without a parallel implementation", async () => {
    const classRows = classClient([
      classReceipt("receipt-1", "student", { created_at: "2026-11-01T05:00:00.000Z" }),
      classReceipt("receipt-2", "student", { created_at: "2026-11-01T06:00:00.000Z" })
    ]);
    const base = { courseId: null, range: "all" as const, timeZone: "Asia/Shanghai", now: NOW };
    const first = await readRecords(fakeClient(fixture()), "student", { ...base, types: ["practice"], limit: 1, cursor: null }, undefined, classRows);
    expect(first.counts.total).toBe(6);
    expect(first.counts.byType.practice).toBe(3);
    expect(first.resultTotal).toBe(3);
    expect(first.summary.totalActivities).toBe(first.resultTotal);
    expect(first.events).toHaveLength(1);
    expect(first.hasMore).toBe(true);
    expect(first.summary.days).toHaveLength(371);

    const seen = [first.events[0].id];
    let cursor = first.nextCursor;
    while (cursor) {
      const page = await readRecords(fakeClient(fixture()), "student", { ...base, types: ["practice"], limit: 1, cursor }, undefined, classRows);
      expect(page.events).toHaveLength(1);
      expect(seen).not.toContain(page.events[0].id);
      seen.push(page.events[0].id);
      cursor = page.nextCursor;
    }
    expect(seen.sort()).toEqual(["classwork:receipt-1", "classwork:receipt-2", "practice:student-attempt"].sort());

    const byCourse = await readRecords(fakeClient(fixture()), "student", { ...base, courseId: "c3", types: [], limit: 20, cursor: null }, undefined, classRows);
    expect(byCourse.resultTotal).toBe(2);
    expect(byCourse.counts.total).toBe(2);
    expect(byCourse.events.every((event) => event.courseId === "c3")).toBe(true);

    const byDate = await readRecords(fakeClient(fixture()), "student", { ...base, courseId: "c3", types: [], range: "last30", limit: 20, cursor: null }, undefined, classRows);
    expect(byDate.resultTotal).toBe(2);
    const today = await readRecords(fakeClient(fixture()), "student", { ...base, courseId: "c3", types: [], range: "today", limit: 20, cursor: null }, undefined, classRows);
    expect(today.resultTotal).toBe(0);
    expect(today.summary.windowActivities).toBe(0);
  });

  it("keeps every same-title attempt, preserves submission time and marks withdrawal", async () => {
    const classRows = classClient([
      classReceipt("receipt-1", "student", { created_at: "2026-11-01T05:00:00.000Z", status: "accepted" }),
      classReceipt("receipt-2", "student", { created_at: "2026-11-01T06:00:00.000Z", status: "needs_revision", withdrawn_at: "2026-11-01T07:00:00.000Z" }),
      classReceipt("receipt-3", "student", { created_at: "2026-11-01T08:00:00.000Z", status: "submitted" })
    ]);
    const active=await readRecords(fakeClient(fixture()),"student",{
      types:["practice"],courseId:"c3",range:"all",limit:20,cursor:null,timeZone:"Asia/Shanghai",now:NOW
    },undefined,classRows);
    expect(active.resultTotal).toBe(2);
    expect(active.events.some(event=>event.meta.withdrawnAt)).toBe(false);
    const result = await readRecords(fakeClient(fixture()), "student", {
      includeWithdrawn:true,types: ["practice"], courseId: "c3", range: "all", limit: 20, cursor: null, timeZone: "Asia/Shanghai", now: NOW
    }, undefined, classRows);
    const events = result.events.filter((event) => event.id.startsWith("classwork:"));
    expect(result.summary).toEqual(active.summary);
    expect(events).toHaveLength(3);
    expect(events.map((event) => event.title)).toEqual(["Same Class Task", "Same Class Task", "Same Class Task"]);
    expect(events.map((event) => event.meta.attemptNumber)).toEqual([3, 2, 1]);
    expect(events.map((event) => event.status)).toEqual(["pending", "withdrawn", "passed"]);
    expect(events.map((event) => event.occurredAt)).toEqual([
      "2026-11-01T08:00:00.000Z",
      "2026-11-01T06:00:00.000Z",
      "2026-11-01T05:00:00.000Z"
    ]);
    expect(events.find((event) => event.id === "classwork:receipt-2")?.meta.withdrawnAt).toBe("2026-11-01T07:00:00.000Z");
  });

  it("falls back to the class receipt page when no frozen workflow is available", () => {
    const event = mapClassSubmissionEvents([{
      id: "receipt", delivery: "delivery", classId: "class-1", courseId: "c3", taskId: "a3",
      course: "Class Course", title: "Class Task", className: "Class A", revision: 2,
      attempt: 1, status: "submitted", time: "2026-11-01T05:00:00.000Z", workflows: []
    }])[0];
    expect(event.links[0]).toEqual({
      kind: "classwork",
      label: "查看班级提交",
      to: "/classwork/delivery/course?task=delivery&receipt=receipt",
      state: { receiptOrigin: "records" }
    });
  });

  it("keeps ordinary records available when class tables are absent", async () => {
    vi.stubEnv("EDUFLOW_PLAN_C_PREVIEW", "");
    try {
      for (const code of ["42P01", "PGRST205"]) {
        const unavailable = { from: () => { throw new ApiError(500, code, "Class table missing"); } } as unknown as SupabaseClient;
        const result = await readRecords(fakeClient(fixture()), "student", {
          types: [], courseId: null, range: "all", limit: 20, cursor: null, timeZone: "Asia/Shanghai", now: NOW
        }, undefined, unavailable);
        expect(result.resultTotal).toBe(4);
        expect(result.events.some((event) => event.id.startsWith("classwork:"))).toBe(false);
      }
    } finally { vi.unstubAllEnvs(); }
  });

  it.each(["42P01", "PGRST205", "42501", "57014"])("propagates %s for required classroom sources", async code => {
    const preview = !!process.env.EDUFLOW_PLAN_C_PREVIEW;

    for (const source of preview ? ["visible_class_readings", "class_task_submissions"] : ["class_task_submissions"]) {
      const error = new ApiError(500, code, "Failed " + source);
      const unavailable = { from(table: string) {
        if (table === source) throw error;
        return fakeClient({}).from(table);
      }} as unknown as SupabaseClient;
      const records = readRecords(fakeClient(fixture()), "student", {
        types: [], courseId: null, range: "all", limit: 20, cursor: null, timeZone: "UTC", now: NOW
      }, undefined, unavailable);
      if (!preview && ["42P01", "PGRST205"].includes(code)) {
        await expect(records).resolves.toMatchObject({ resultTotal: 4 });
      } else {
        await expect(records).rejects.toBe(error);
      }
    }
  });

  it("reports a failed class source rather than showing an incomplete history", async () => {
    const error = new ApiError(500, "57014", "Receipt query timed out");
    const unavailable = { from: () => { throw error; } } as unknown as SupabaseClient;
    await expect(readRecords(fakeClient(fixture()), "student", {
      types: [], courseId: null, range: "all", limit: 20, cursor: null, timeZone: "UTC", now: NOW
    }, undefined, unavailable)).rejects.toThrow(error);
  });

  it("reads old submission tables without withdrawal columns", async () => {
    const result = await readRecords(fakeClient(fixture()), "student", {
      types: ["practice"], courseId: "c3", range: "all", limit: 20, cursor: null, timeZone: "Asia/Shanghai", now: NOW
    }, undefined, legacyClassClient([classReceipt("receipt-old", "student", { status: "accepted" })]));
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({ id: "classwork:receipt-old", status: "passed", occurredAt: "2026-11-01T05:00:00.000Z" });
    expect(result.events[0].meta.withdrawnAt).toBeUndefined();
  });
});
