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
  type PracticeRun,
  type PracticeTask,
} from "../../src/features/course/classroom/model";
import { validateClassRuns } from "./classPractice";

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
  cases,
};
function sample(index: number, model = false): PracticeRun {
  const definition = createWorkflowV2("Test");
  definition.workflowId = "test-workflow";
  definition.revision = 1;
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
describe("class workflow submission evidence", () => {
  it("counts distinct inputs and measures pure computation", () => {
    expect(validateClassRuns(task, [sample(0), sample(1)]).metrics).toEqual({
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
      expect(() => validateClassRuns(task, records)).toThrow();
  });
  it("requires the selected workflow for all submitted cases while allowing different revisions", () => {
    const first = sample(0);
    const second = sample(1);
    second.document.definition.revision += 1;
    expect(validateClassRuns(task, [first, second]).metrics.runs).toBe(2);
    second.document.definition.workflowId = "other-workflow";
    expect(() => validateClassRuns(task, [first, second])).toThrow(/同一个工作流/);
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
    expect(() =>
      validateClassRuns(task, [
        sample(0),
        { ...sample(1), output: "x".repeat(1024 * 1024) },
      ]),
    ).toThrow(/1 MiB/);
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
  it("recomputes deterministic checks and ignores client totals",()=>{
    const {assignment,runs,releaseId}=fixture()
    runs[1].document.definition.revision++
    const saved=validateClassRuns(assignment,runs,releaseId)
    expect(saved.runs[0].selfReview).toMatchObject({score:0,passed:false})
  })
  it("rejects a review from a different case or publication",()=>{
    const {assignment,runs,releaseId}=fixture()
    expect(()=>validateClassRuns(assignment,runs,crypto.randomUUID())).toThrow(/报告/)
    runs[1].selfReview.caseId=runs[0].caseId
    expect(()=>validateClassRuns(assignment,runs,releaseId)).toThrow(/报告/)
  })
  it("rejects mixed workflow logic and incomplete model scores",()=>{
    const {assignment,runs,releaseId}=fixture()
    runs[1].document.definition.nodes[0].config={mode:'changed'}
    expect(()=>validateClassRuns(assignment,runs,releaseId)).toThrow(/版本/)
    assignment.rubric.criteria[0].method='ai'
    expect(()=>validateClassRuns(assignment,runs,releaseId)).toThrow(/依据/)
  })
})

describe("classroom privacy boundary", () => {
  const input = { source: studentSlot };
  const fileTask = { ...task, cases: [{ ...task.cases[0], input }], minimumRuns: 1,
    inputSchema: {type:"object",properties:{source:fileSchema()}} };
  it("submits an untrusted local-use marker and only step metadata", () => {
    const run = sample(0);
    run.input = {source:{kind:"workflow-file",id:"local:123",mime:"text/plain",sha256:"abc",size:8,name:"never-send.txt"}};
    run.steps[0].input = "marker-never-send";
    run.steps[0].output = {secret:"marker-never-send"};
    expect(()=>validateClassRuns(fileTask,[run])).toThrow();
    const [safe] = projectRuns([run]);
    const result = validateClassRuns(fileTask,[safe]);
    expect(result.runs[0].input).toEqual({source:localFileUsed});
    expect(JSON.stringify(result.runs)).not.toContain("never-send");
    expect(result.runs[0].steps[0]).not.toHaveProperty("output");
    expect(()=>validateClassRuns(fileTask,[{...safe,input:{source:{...localFileUsed,verified:true}}}])).toThrow();
  });
  it.each(["blob:https://example.test/abc", "local:123", "data:application/pdf;base64,YQ==",
    "https://example.test/storage/v1/object/sign/course/x", {apiKey:"example"}, {kind:"workflow-file"}])(
    "blocks private values on client and server", output => {
      const run = sample(0);
      run.output = typeof output === "string" ? output : output.kind ? {kind:output.kind} : {apiKey:"example"};
      expect(()=>projectRuns([run])).toThrow();
      expect(()=>validateClassRuns(task,[run,sample(1)])).toThrow();
    });
});
