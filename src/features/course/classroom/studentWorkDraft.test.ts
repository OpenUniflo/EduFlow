import { describe, expect, it } from "vitest";
import { caseDeclarations } from "./workArtifact";
import { caseSelectionComplete, type PracticeDelivery, type PracticeDraft, type PracticeRun, type PracticeTask } from "./model";
import {
  beginPracticeDraft,
  legacyPracticeDraftCategory,
  practiceDraftCategory,
  readLegacyPracticeDraft,
  readOrMigratePracticeDraft,
  readPracticeDraft,
  resumeWorkflowId,
  switchPracticeWorkflow,
  type PracticeDraftStorage,
  type StoredPracticeDraft,
} from "./studentWorkDraft";

const task: PracticeTask = {
  id: "task",
  courseId: "course",
  courseTitle: "Course",
  title: "Task",
  description: "Do the task",
  expectedOutput: "Output",
  acceptanceCriteria: ["Criterion"],
  requirements: [],
  workflowTemplateId: "template",
  knowledge: [{ id: "knowledge", title: "Knowledge" }],
  materials: [],
  prerequisites: [],
  minimumRuns: 2,
  cases: [
    { id: "case-a", name: "A", input: { seed: 1 } },
    { id: "case-b", name: "B", input: { seed: 2 } },
  ],
};

function run(caseId: string, workflowId: string, seed = 1): PracticeRun {
  return {
    caseId,
    runId: `${caseId}:${workflowId}`,
    startedAt: "2026-12-10T00:00:00.000Z",
    finishedAt: "2026-12-10T00:00:01.000Z",
    input: { seed },
    output: null,
    document: {
      definition: {
        schemaVersion: "2.0", workflowId, revision: 1, name: workflowId, description: "",
        entryNodeId: "start", nodes: [], transitions: [], inputSchema: {}, outputSchema: {},
      },
      editor: { nodes: {}, edges: {} },
    } as unknown as PracticeRun["document"],
    steps: [],
    references: [],
  };
}

const delivery = (overrides: Partial<PracticeDelivery> = {}): PracticeDelivery => ({
  id: "delivery", releaseId: "release-1", className: "Class", started: true,
  revision: 3, task, latest: null, history: [], blocked: null, ...overrides,
});

describe("classwork draft work selection", () => {
  const proofs = (draft: PracticeDraft, revision = 1) => caseDeclarations(
    { ...task, submissionMode: "runs" }, { workflowId: draft.workflowId!, revision },
    draft.runs, {}, draft.releaseId,
  ) ?? [];
  it("reopens the same selected work and only its runs after a reload", () => {
    const stored = readPracticeDraft({
      releaseId: "release-1", workflowId: "work-b",
      runs: [run("case-a", "work-a", 1), run("case-a", "work-b", 1)],
    }, "release-1");
    expect(stored).toMatchObject({ workflowId: "work-b" });
    expect(stored?.runs.map(item => item.runId)).toEqual(["case-a:work-b"]);
    expect(readPracticeDraft({ releaseId: "old-release", runs: [] }, "release-1")).toBeNull();
  });

  it("resumes the newest submission, including a withdrawn one, then falls back to the active work", () => {
    expect(resumeWorkflowId(delivery({
      latest: { id: "s1", created_at: "", status: "needs_revision", feedback: null,
        metrics: { runs: 1, cases: 1, tokens: 0, missingReceipts: 0, calls: 0, medianMs: 0 },
        work: { workflowId: "active-work", runId: "run" } },
      history: [
        { id: "s2", created_at: "", status: "accepted", withdrawn_at: "2026-12-11T00:00:00Z",
          metrics: { runs: 2, cases: 2, tokens: 0, missingReceipts: 0, calls: 0, medianMs: 0 }, workflowId: "withdrawn-work" },
        { id: "s1", created_at: "", status: "needs_revision",
          metrics: { runs: 1, cases: 1, tokens: 0, missingReceipts: 0, calls: 0, medianMs: 0 }, workflowId: "active-work" },
      ],
    }))).toBe("withdrawn-work");
    expect(resumeWorkflowId(delivery({
      latest: { id: "s1", created_at: "", status: "needs_revision", feedback: null,
        metrics: { runs: 1, cases: 1, tokens: 0, missingReceipts: 0, calls: 0, medianMs: 0 },
        work: { workflowId: "active-work", runId: "run" } },
      history: [],
    }))).toBe("active-work");
  });

  it("resumes a withdrawn definition without a run", () => {
    expect(resumeWorkflowId({history:[{id:"s",source:"saved",status:"submitted",
      created_at:"",withdrawn_at:"2026-12-12",metrics:{runs:0,cases:0,tokens:0,missingReceipts:0,calls:0,medianMs:0}}],latest:null})).toBe("saved");
  });

  it("drops runs frozen from another work when the learner changes work", () => {
    const draft: PracticeDraft = {
      ...beginPracticeDraft("release-1", "work-a"),
      runs: [run("case-a", "work-a", 1), run("case-b", "work-a", 2)],
    };
    expect(proofs(draft).map(p => p.runId)).toEqual(["case-a:work-a", "case-b:work-a"]);
    expect(caseSelectionComplete(task, proofs(draft), () => true)).toBe(true);
    expect(proofs(draft, 2)).toEqual([]);
    const switched = switchPracticeWorkflow(draft, "work-b");
    expect(switched).toMatchObject({ workflowId: "work-b", releaseId: "release-1" });
    expect(switched.runs).toEqual([]);
    expect(caseSelectionComplete(task, proofs(switched), () => true)).toBe(false);
    const next = proofs({ ...switched, runs: [run("case-a", "work-b", 1), run("case-b", "work-b", 2)] });
    expect(next.map(p => p.runId)).toEqual(["case-a:work-b", "case-b:work-b"]);
    expect(caseSelectionComplete(task, next, () => true)).toBe(true);
  });

  it("does not count a mixed-work or incomplete selection as ready", () => {
    const draft: PracticeDraft = {
      ...beginPracticeDraft("release-1", "work-a"),
      runs: [run("case-a", "work-a", 1), run("case-b", "work-b", 2)],
    };
    expect(proofs(draft).map(p => p.runId)).toEqual(["case-a:work-a"]);
    expect(caseSelectionComplete(task, proofs(draft), () => true)).toBe(false);
    const incomplete = { ...draft, runs: [run("case-a", "work-a", 1)] };
    expect(caseSelectionComplete(task, proofs(incomplete), () => true)).toBe(false);
  });
});

function latest(id: string): NonNullable<PracticeDelivery["latest"]> {
  return {
    id, created_at: "2026-12-10T00:00:00.000Z", status: "needs_revision",
    feedback: null,
    metrics: { runs: 2, cases: 2, tokens: 0, missingReceipts: 0, calls: 0, medianMs: 0 },
    work: { workflowId: "work", runId: "case-a:work" },
  };
}

function memoryStorage(initial: Record<string, unknown> = {}) {
  const values = new Map(Object.entries(initial));
  const storage: PracticeDraftStorage = {
    async read<T>(owner: string, category: string): Promise<T | undefined> {
      return values.get(owner + ":" + category) as T | undefined;
    },
    async update<T>(
      owner: string,
      category: string,
      change: (current: T | undefined) => T,
    ): Promise<T> {
      const key = owner + ":" + category;
      const next = change(values.get(key) as T | undefined);
      values.set(key, next);
      return next;
    },
  };
  return { values, storage };
}

describe("legacy classwork draft migration", () => {
  it("uses the exact release and attempt keys", () => {
    expect(practiceDraftCategory("delivery")).toBe("classwork:delivery");
    expect(legacyPracticeDraftCategory("delivery", "release-1", "attempt-2"))
      .toBe("classwork:delivery:release-1:attempt-2");
    expect(legacyPracticeDraftCategory("delivery", "release-1"))
      .toBe("classwork:delivery:release-1:first");
  });

  it("reads the old {requestId,runs} shape without dropping runs", () => {
    const legacy = {
      requestId: "legacy-request",
      runs: [run("case-a", "work-a", 1), run("case-b", "work-a", 2)],
    };
    const stored = readLegacyPracticeDraft(legacy, "release-1");
    expect(stored).toMatchObject({
      releaseId: "release-1",
      requestId: "legacy-request",
      workflowId: "work-a",
    });
    expect(stored?.runs.map((item) => item.runId)).toEqual([
      "case-a:work-a",
      "case-b:work-a",
    ]);
    expect(readLegacyPracticeDraft({ runs: [] }, "release-1")).toBeNull();
  });

  it("migrates selected runs and the idempotency request into the new key", async () => {
    const legacy = {
      requestId: "legacy-request",
      runs: [run("case-a", "work-a", 1), run("case-b", "work-a", 2)],
    };
    const { values, storage } = memoryStorage({
      ["learner:" + legacyPracticeDraftCategory("delivery", "release-1", "attempt-1")]: legacy,
    });
    const loaded = await readOrMigratePracticeDraft(
      "learner",
      delivery({ latest: latest("attempt-1") }),
      storage,
    );
    expect(loaded).toEqual({
      releaseId: "release-1",
      requestId: "legacy-request",
      workflowId: "work-a",
      runs: legacy.runs,
    });
    expect(
      values.get("learner:" + practiceDraftCategory("delivery")),
    ).toEqual(loaded);
  });

  it("keeps a current draft another tab committed during migration", async () => {
    const legacy = {
      requestId: "legacy-request",
      runs: [run("case-a", "work-a", 1)],
    };
    const concurrent: StoredPracticeDraft = {
      releaseId: "release-1", requestId: "tab-2-request",
      workflowId: "work-b", runs: [],
    };
    const storage: PracticeDraftStorage = {
      async read<T>(_owner: string, category: string): Promise<T | undefined> {
        return (category === practiceDraftCategory("delivery")
          ? undefined
          : legacy) as T | undefined;
      },
      async update<T>(
        _owner: string,
        _category: string,
        change: (current: T | undefined) => T,
      ): Promise<T> {
        return change(concurrent as T);
      },
    };
    const loaded = await readOrMigratePracticeDraft(
      "learner",
      delivery({ latest: latest("attempt-1") }),
      storage,
    );
    expect(loaded).toEqual(concurrent);
  });

  it("never reads a legacy draft from another release", async () => {
    const otherRelease = {
      requestId: "old-release-request",
      runs: [run("case-a", "work-a", 1)],
    };
    const { values, storage } = memoryStorage({
      ["learner:" + legacyPracticeDraftCategory("delivery", "release-old", "first")]:
        otherRelease,
    });
    const loaded = await readOrMigratePracticeDraft(
      "learner",
      delivery({ latest: null }),
      storage,
    );
    expect(loaded).toMatchObject({ releaseId: "release-1", runs: [] });
    expect(loaded.requestId).toBeUndefined();
    expect(
      values.get("learner:" + legacyPracticeDraftCategory("delivery", "release-old", "first")),
    ).toEqual(otherRelease);
  });

  it("keeps the migrated draft after a reload", async () => {
    const legacy = {
      requestId: "legacy-request",
      runs: [run("case-a", "work-a", 1), run("case-b", "work-a", 2)],
    };
    const { values, storage } = memoryStorage({
      ["learner:" + legacyPracticeDraftCategory("delivery", "release-1", "first")]: legacy,
    });
    const first = await readOrMigratePracticeDraft(
      "learner", delivery({ latest: null }), storage,
    );
    const second = await readOrMigratePracticeDraft(
      "learner", delivery({ latest: null }), storage,
    );
    expect(second).toEqual(first);
    expect(second).toMatchObject({
      workflowId: "work-a",
      requestId: "legacy-request",
    });
    expect(
      values.get("learner:" + practiceDraftCategory("delivery")),
    ).toEqual(first);
  });
});
