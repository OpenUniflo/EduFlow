import { describe, expect, it, vi } from "vitest";
import { assignmentPlugin } from "./plugins/assignment.js";
import { AssistantPracticeTurn } from "./assistantPracticeTurn.js";
import { planCPreview } from "./planCPreview.js";
import { submitAssignmentFromAssistant } from "./assistantSubmission.js";

type Row = Record<string, unknown>;
function unexpected(name: string): never { throw new Error("Unexpected RPC " + name); }
function fakeClient(tables: Record<string, Row[]>, rpc: (name: string, args: Row) => unknown = (name) => { throw new Error("Unexpected RPC " + name); }) {
  function from(table: string) {
    let rows = [...(tables[table] ?? [])];
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { rows = rows.filter((row) => row[key] === value); return query; },
      in: (key: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(row[key])); return query; },
      is: (key: string, value: unknown) => { rows = rows.filter((row) => (value === null ? row[key] == null : row[key] === value)); return query; },
      range: async (start: number, end: number) => ({ data: rows.slice(start, end + 1), error: null }),
      limit: () => query,
      order: () => query,
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      single: async () => ({ data: rows[0] ?? null, error: null }),
      upsert: async (value: Row) => ({ data: value, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data: rows, error: null }))
    };
    return query;
  }
  return { from, rpc: async (name: string, args: Row) => rpc(name, args) } as never;
}

const baseTables = (): Record<string, Row[]> => ({
  courses: [{ id: "course", lifecycle: "published", revision: "edition-1" }],
  course_assignments: [{ id: "task", course_id: "course", title: "任务", description: "说明", requirements: [], expected_output: "结果", acceptance_criteria: ["有证据"], experience: { type: "answer" }, mode: "instruction" }],
  assignment_coverages: [{ course_id: "course", assignment_id: "task", node_id: "node" }],
  assignment_dependencies: [],
  user_assignment_states: [{ user_id: "learner", course_id: "course", assignment_id: "task", status: "started" }],
  curriculum_coverages: [{ course_id: "course", node_id: "node" }],
  knowledge_nodes: [{ id: "node", status: "active" }],
  user_knowledge_states: [{ user_id: "learner", node_id: "node", status: "learned" }],
  learning_attempts:[{id:"attempt",user_id:"learner",attempt_number:1,submitted_at:"2026-01-01T00:00:00Z"}],
  performance_results: [{ id: "result", outcome: "pending", feedback: {}, evaluator_kind: "manual" }]
});

describe("assistant submission boundary", () => {
  it("rejects an attachment owned by another learner before writing an Attempt", async () => {
    const rpc = vi.fn();
    const tables = baseTables();
    tables.user_evidence_sources = [{ id: "11111111-1111-4111-8111-111111111111", user_id: "someone-else", parse_status: "ready", archived_at: null, source_sha256: "hash" }];
    const client = fakeClient(tables, rpc);
    await expect(submitAssignmentFromAssistant({
      client, server: client, user: { id: "learner" } as never,
      courseId: "course", assignmentId: "task", note: "我的结果",
      attachmentSourceIds: ["11111111-1111-4111-8111-111111111111"], idempotencyKey: "assistant-turn-task"
    })).rejects.toMatchObject({ status: 422, code: "private_submission" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("writes a text-only Attempt even when the account owns evidence", async () => {
    const rpc = vi.fn((name: string) => name === "record_conversation_assignment_attempt"
      ? { data: [{ attempt_id: "attempt", result_id: "result", outcome: "pending", duplicate: false }], error: null }
      : unexpected(name));
    const tables = baseTables();
    tables.user_evidence_sources = [{ id: "11111111-1111-4111-8111-111111111111", user_id: "learner", parse_status: "ready", archived_at: null, source_sha256: "hash" }];
    const client = fakeClient(tables, rpc);
    if(planCPreview()){
      const target = { courseId:"course", assignmentId:"task" };
      const context = {workspace:"learning",experienceMode:"learn"} as const;
      const earlier = new AssistantPracticeTurn(context);
      earlier.observe(target.courseId,"before",target.assignmentId);
      for(const practice of [earlier,new AssistantPracticeTurn({...context,...target}),
        new AssistantPracticeTurn({...context,...target,revision:"before"})]){
        await expect(submitAssignmentFromAssistant({client,server:client,user:{id:"learner"} as never,
          ...target,practice,note:"原答案",idempotencyKey:"stale"})).rejects.toMatchObject({code:"practice_terms_changed"});
      }
      expect(rpc).not.toHaveBeenCalled();
    }
    const result = await submitAssignmentFromAssistant({
      client, server: client, user: { id: "learner" } as never,
      courseId: "course", assignmentId: "task", note: "我的结果",
      idempotencyKey: "assistant-turn-task"
    });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain("attachmentSourceIds");
    expect(result).toMatchObject({ status: "submitted", attemptId: "attempt", duplicate: false });
    expect(rpc).toHaveBeenCalledWith("record_conversation_assignment_attempt", expect.objectContaining({
      p_learner_user_id: "learner", p_revision: "edition-1", p_idempotency_key: "assistant-turn-task",
      p_response: expect.objectContaining({ submissionMode: "conversation", requestedEvaluator: "teacher" })
    }));
    const write = assignmentPlugin.writes!.submitAssignment;
    const pending = { ...result, evaluatorKind: "ai" };
    expect(write.result(pending).evaluationPending).toBe(true);
    expect(write.result({ ...pending, duplicate: true })).not.toHaveProperty("evaluationPending");
    expect(write.result(result)).not.toHaveProperty("evaluationPending");
  });
});
