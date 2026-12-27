import { projectRuns } from "../../src/features/course/classroom/submission.js";
import { fileSchema, studentSlot, localFileUsed } from "../../src/features/workflow/domain/v2/files.js";
import { describe, expect, it } from "vitest";
import {
  createEditorV2,
  createNodeV2,
  createWorkflowV2,
} from "../../src/features/workflow/domain/v2/factory";
import {
  practiceMetrics,
  selectedPracticeRuns,
  type PracticeRun,
  type PracticeTask,
} from "../../src/features/course/classroom/model";
import { portablePackage } from "../../src/features/workflow/domain/v2/workflowPackage";
import { caseDeclarations, readWorkArtifact } from "../../src/features/course/classroom/workArtifact";
import { upgradePractice, type Progress } from "../../src/features/course/classroom/taskReview";
import { verifyCaseHistory } from "../../src/features/course/practice/verifyCaseHistory";
import { selectedSubmission } from "../../src/features/course/practice/resultDelivery";
import { receiptReview } from "../../src/shared/learning/practiceLifecycle";
import { quoteAppearsInSubmission, readSubmissionContent } from "./assignmentAiEvaluation";
import { saveClassReview } from "./reviewDecision";
import { requireSafeSubmission } from "./submissionPrivacy";

const cases = [
  { id: "first", name: "First", input: { a: 1 } },
  { id: "second", name: "Second", input: { a: 2 } },
];
const task: PracticeTask = {
  id: "task",
  courseId: "course",
  title: "Task",
  courseTitle: "Course",
  description: "",
  expectedOutput: "",
  requirements: [],
  acceptanceCriteria: [],
  knowledge: [],
  materials: [],
  prerequisites: [],
  workflowTemplateId: "template",
  minimumRuns: 2,
  submissionMode: "runs",
  cases,
};
function sample(index: number, model = false): PracticeRun {
  const definition = createWorkflowV2("Test");
  definition.workflowId = "test-workflow";
  definition.revision = 1;
  definition.inputSchema = { type: "object", properties: { a: { type: "integer" } } };
  const runId = crypto.randomUUID();
  const node = createNodeV2(model ? "core.llm" : "core.transform", "step");
  definition.nodes.splice(1, 0, node);
  return {
    caseId: cases[index].id,
    runId,
    startedAt: "2026-01-01T00:00:00Z",
    finishedAt: "2026-01-01T00:00:01Z",
    input: cases[index].input,
    output: "Done",
    references: [],
    document: { definition, editor: createEditorV2(definition) },
    steps: [
      {
        stepId: "one",
        runId,
        nodeId: "step",
        invocation: 1,
        attempt: 1,
        status: "success",
        input: {},
        output: {},
      },
    ],
  };
}
// Exercise the same projection and server reader as the confirmation dialog.
function confirmed(runs: PracticeRun[], assignment = task, releaseId = "release", workDocument = runs[0].document) {
  const { definition, editor } = workDocument;
  const pack = portablePackage({
    format: "eduflow.workflow", version: 2, root: { definition, editor, resourceHints: [] }, children: [],
  }, assignment.submissionMode === "proofs" ? "pinned" : "component");
  const work = { version: 1, workflowId: definition.workflowId, revision: definition.revision, pack };
  return readWorkArtifact({ ...work, caseResults: caseDeclarations(assignment, work, runs, {}, releaseId) }, assignment);
}

describe("class workflow submission evidence", () => {
  it("counts distinct inputs and measures pure computation", () => {
    const runs = [sample(0), sample(1)];
    expect(confirmed(runs).caseResults?.map(row => row.runId)).toEqual(runs.map(run => run.runId));
    expect(practiceMetrics(runs)).toEqual({
      runs: 2,
      cases: 2,
      calls: 0,
      tokens: 0,
      missingReceipts: 0,
      medianMs: 1000,
    });
  });
  it("rejects duplicate runs, wrong inputs and missing cases", () => {
    const a = sample(0),
      b = sample(1);
    for (const records of [
      [a],
      [a, a],
      [a, sample(0)],
      [a, { ...b, input: a.input }],
    ])
      expect(() => confirmed(records)).toThrow(/指定案例/);
  });
  it("requires one selected workflow and revision for all submitted cases", () => {
    const first = sample(0);
    const second = sample(1);
    expect(confirmed([first, second]).caseResults).toHaveLength(2);
    second.document.definition.revision += 1;
    second.document.editor = createEditorV2(second.document.definition);
    for (const order of [[first, second], [second, first]])
      expect(() => confirmed(order, task, "release", first.document)).toThrow(/当前作品版本/);
    second.document.definition.revision = 1;
    second.document.definition.workflowId = "other-workflow";
    second.document.editor = createEditorV2(second.document.definition);
    expect(() => confirmed([first, second])).toThrow(/当前作品版本/);
  });
  it("keeps unknown model usage distinct from zero or partial totals", () => {
    const a = sample(0, true),
      b = sample(1, true);
    expect(practiceMetrics([a]).tokens).toBeNull();
    b.steps[0].modelUsage = { model: "test", totalTokens: 7 };
    expect(practiceMetrics([a, b])).toMatchObject({
      tokens: 7,
      calls: 2,
      missingReceipts: 1,
    });
  });
  it("rejects oversized evidence without truncating the steps", () => {
    const runs = [sample(0), { ...sample(1), output: "x".repeat(1024 * 1024) }];
    expect(() => projectRuns(runs)).toThrow();
    const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
    runs[1].output = "";
    runs[1].output = ".".repeat(1024 * 1024 - size(projectRuns(runs)));
    expect(size(projectRuns(runs))).toBe(1024 * 1024);
    runs[1].output += ".";
    expect(() => projectRuns(runs)).toThrow(/过大/);
    const work = confirmed(runs);
    expect(work.caseResults?.map(row => row.output)).toEqual([null, null]);
    expect(runs[1].steps).toHaveLength(1);
    const root = work.pack.root.definition;
    root.description = ".".repeat(8 * 1024 * 1024 - size(work));
    expect(size(readWorkArtifact(work, task))).toBe(8 * 1024 * 1024);
    root.description += ".";
    expect(() => readWorkArtifact(work, task)).toThrow(/过大/);
  });
});

describe("versioned student reports",()=>{
  function fixture() {
    const a=sample(0), b={...sample(1),document:structuredClone(a.document)};
    const releaseId=crypto.randomUUID()
    const rubric:NonNullable<PracticeTask['rubric']>={source:'choose',version:1,auto:true,mode:'all',ratio:100,cutoff:80,
      criteria:[{id:'C',description:'Equal',field:'',method:'exact',max:10,min:10,name:'C'}]}
    const assignment={...task,rubric,cases:cases.map(c=>({...c,expected:'OK'}))}
    const runs=[a,b].map(row=>({...row,selfReview:{status:'complete' as const,version:1 as const,marks:[],runId:row.runId,caseId:row.caseId,releaseId,score:100,passed:true}}))
    return {assignment,runs,releaseId}
  }
  function restore(rows: PracticeRun[]) {
    // Before releaseId was stored on the attempt, the local report held it.
    return upgradePractice({ history: rows } as Progress).history;
  }
  it("migrates the release and drops client scores from confirmed case proofs", () => {
    const { assignment, runs, releaseId } = fixture();
    const restored = restore(runs);
    expect(restored.map(row => row.releaseId)).toEqual([releaseId, releaseId]);
    expect(restored.every(row => !("selfReview" in row))).toBe(true);
    const work = confirmed(restored, assignment, releaseId);
    expect(work.caseResults).toEqual(runs.map(({ caseId, runId }, i) => ({
      caseId, runId, revision: 1, name: cases[i].name, output: null,
    })));
    expect(JSON.stringify(work)).not.toMatch(/selfReview|score|passed|expected/);
    runs[1].document.definition.revision++;
    expect(() => confirmed(restore(runs), assignment, releaseId)).toThrow(/当前作品版本/);
  });
  it("rejects a review from a different case or publication", () => {
    const { assignment, runs, releaseId } = fixture();
    const { workflowId, revision } = runs[0].document.definition;
    const stale = crypto.randomUUID();
    expect(caseDeclarations(assignment, { workflowId, revision }, restore(runs), {}, stale)).toEqual([]);
    expect(() => confirmed(restore(runs), assignment, stale)).toThrow(/重新选择工作流作品/);
    runs[1].selfReview.caseId = runs[0].caseId;
    expect(restore(runs).map(row => row.runId)).toEqual([runs[0].runId]);
    expect(() => confirmed(restore(runs), assignment, releaseId)).toThrow(/指定案例/);
  });
  it("rejects changed workflow logic and incomplete review evidence", async () => {
    const { assignment, runs, releaseId } = fixture();
    const selected = restore(runs);
    const work = { definition: runs[0].document.definition, references: [] };
    const context = { releaseId, deliveryId: "delivery", outputInputs: {} };
    const check = () => verifyCaseHistory({ async classRun(id) {
      return runs.find(row => row.runId === id)!;
    } }, assignment, context, work, selected);
    await check();
    const node = runs[1].document.definition.nodes[0];
    const original = node.config;
    node.config = { mode: "changed" };
    await expect(check()).rejects.toThrow(/版本/);
    node.config = original;
    await check();
    assignment.rubric.criteria[0].method = "ai";
    const criteria = ["Equal"];
    const access = receiptReview({ scope: "class", current: true, status: "submitted",
      hasQuestion: true, resultAvailable: true, criteria });
    expect(access.canGrade).toBe(true);
    await expect(saveClassReview({} as Parameters<typeof saveClassReview>[0], "teacher", "receipt",
      releaseId, access, criteria, { releaseId, requestId: crypto.randomUUID(), feedback: "Feedback",
        judgments: runs[0].selfReview.marks })).rejects.toMatchObject({ code: "invalid_criterion" });
    expect(quoteAppearsInSubmission("ok", "ok")).toBe(true);
    expect(quoteAppearsInSubmission("ok", "other")).toBe(false);
    const proofs = { ...assignment, submissionMode: "proofs" as const };
    const artifact = await selectedSubmission(confirmed(restore(runs), proofs, releaseId),
      { owner: "learner", releaseId, deliveryId: "delivery", task: proofs, inputs: {} });
    await expect(readSubmissionContent({} as Parameters<typeof readSubmissionContent>[0], "learner",
      { kind: "workflow", runId: runs[0].runId, resultArtifact: artifact })).rejects.toThrow(/工作流提交需要老师验收/);
  });
});

describe("classroom privacy boundary", () => {
  const input = { source: studentSlot };
  const fileTask = { ...task, cases: [{ ...task.cases[0], input }], minimumRuns: 1,
    inputSchema: {type:"object",properties:{source:fileSchema()}} };
  it("submits an untrusted local-use marker and only step metadata", () => {
    const run = sample(0);
    run.input = {source:{kind:"workflow-file",id:"local:123",mime:"text/plain",sha256:"abc",size:8,name:"never-send.txt"}};
    run.steps[0].input = "marker-never-send";
    run.steps[0].output = {secret:"marker-never-send"};
    expect(() => requireSafeSubmission([run])).toThrow();
    const [safe] = projectRuns([run]);
    expect(() => requireSafeSubmission([safe])).not.toThrow();
    expect(safe.input).toEqual({ source: localFileUsed });
    expect(JSON.stringify(safe)).not.toContain("never-send");
    expect(safe.steps[0]).not.toHaveProperty("output");
    expect(safe.steps[0]).not.toHaveProperty("input");
    expect(selectedPracticeRuns(fileTask, [safe], 1)).toBe(true);
    expect(selectedPracticeRuns(fileTask, [{ ...safe, input: { source: { ...localFileUsed, verified: true } } }], 1)).toBe(false);
  });
  it.each(["blob:https://example.test/abc", "local:123", "data:application/pdf;base64,YQ==",
    "https://example.test/storage/v1/object/sign/course/x", {apiKey:"example"}, {kind:"workflow-file"}])(
    "blocks private values on client and server", output => {
      const run = sample(0);
      run.output = typeof output === "string" ? output : output.kind ? {kind:output.kind} : {apiKey:"example"};
      expect(()=>projectRuns([run])).toThrow();
      expect(() => requireSafeSubmission([run, sample(1)])).toThrow();
    });
});
