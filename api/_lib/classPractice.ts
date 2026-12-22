import { outputContractSchema } from "../../src/features/course/learningPoints/outputContract.js";
import { requireSafeSubmission } from "./submissionPrivacy.js";
import { submissionRun } from "../../src/features/course/classroom/submission.js";
import {sameCaseInput} from "../../src/features/workflow/domain/v2/files.js";
import { checkMarks, calculate, withoutScores, executionShape, ruleMarks, reportSchema, rubricSchema } from "../../src/features/course/classroom/assessment.js";
import { z } from "zod";
import { ApiError } from "./http.js";
import { workflowSecretProjection } from "./workflowV2Protocol.js";
import {
  missingPracticeCases,
  practiceMetrics,
  sameInput,
  type PracticeRun,
  type PracticeTask,
  type TaskExclusion,
} from "../../src/features/course/classroom/model.js";
import type { CourseRuntimeData } from "../../src/features/course/runtime/courseRuntime.js";
import type { CourseAuthoringDraftState } from "../../src/features/course/authoring/courseAuthoringDraft.js";

export const settingsSchema = z.object({
  guidance:z.object({
    source:z.enum(["preset","choose"]),
    criteria:z.array(z.object({id:z.string().min(1).max(150),name:z.string().trim().min(1).max(150),description:z.string().trim().max(1500)})).min(1).max(100)
      .refine(list=>new Set(list.map(x=>x.id)).size===list.length)
  }).optional(),rubric:rubricSchema.optional(),resource:z.string().max(12000).optional(),
  inputSchema:z.record(z.string(),z.json()).optional(),outputSchema:z.record(z.string(),z.json()).optional(),
  minimumRuns: z.number().int().min(1).max(12),
  cases: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        name: z.string().trim().min(1).max(120),
        description: z.string().max(1200).optional(),
        input: z.json(),expected:z.json().optional(),
      }),
    )
    .min(1)
    .max(12),
});
export function buildClassTasks(
  runtime: CourseRuntimeData,
  titles: Map<string, string>,
  materialVersions:Record<string,number>={},
  placementPoints: ReadonlySet<string> = new Set(),
  allowGeneral = false,
) {
  const tasks: PracticeTask[] = [];
  const excluded: TaskExclusion[] = [];
  for (const a of runtime.assignments) {
    const ids = [...new Set(runtime.assignmentCoverages.filter(c => c.assignmentId === a.id).map(c => c.nodeId))];
    const position = a.pointPlacement;
    const point = position?.nodeId;
    const exclude = (field: TaskExclusion["field"], reason: string) => excluded.push({id:a.id, title:a.title, node:ids[0] || point || "", field, reason});
    if (position && (ids.length || !point || !placementPoints.has(point) || !titles.has(point)
      || typeof position.required !== "boolean" || !runtime.curriculumCoverages.some(c => c.nodeId === point))) {
      exclude("knowledge", "请核对实践所在的课程学习点"); continue;
    }
    if (!ids.length && !point) { exclude("knowledge", "尚未安排到学习点"); continue; }
    if (!ids.every(id => titles.has(id) && runtime.curriculumCoverages.some(c => c.nodeId === id))) {
      exclude("knowledge", "关联知识点尚未进入课程"); continue;
    }
    const general = allowGeneral && a.mode === "instruction";
    if (!general && a.mode !== "workflow") { exclude("type", "一般实践保存在课程中，本轮班级作业仅接收工作流实训"); continue; }
    if (!a.description.trim()) { exclude("description", "缺少任务说明"); continue; }
    if (!a.expectedOutput.trim()) { exclude("output", "缺少预期产出"); continue; }
    if (!a.acceptanceCriteria.some(c => c.trim())) { exclude("criteria", "缺少任务要求"); continue; }
    if (!general && !a.workflowTemplateId && (a.classPractice?.guidance??a.classPractice?.rubric)?.source!=="choose") { exclude("template", "尚未选择起步工作流"); continue; }
    const settings: ReturnType<typeof settingsSchema.safeParse> = general
      ? {success:true, data:{minimumRuns:0,cases:[]}}
      : settingsSchema.safeParse(a.classPractice);
    if (!settings.success || new Set(settings.data.cases.map(c => c.id)).size !== settings.data.cases.length) {
      exclude("cases", "请补全案例名称，并设置 1 至 12 次运行"); continue;
    }
    if(settings.data.guidance || settings.data.rubric) {
      const options=withoutScores(settings.data);
      if(!options.guidance?.criteria.length){exclude("criteria","请填写任务要求");continue}
      settings.data={...options,minimumRuns:options.cases.length}
    }
    const contract = allowGeneral && a.outputContract!==undefined ? outputContractSchema.safeParse(a.outputContract) : undefined;
    if (contract && !contract.success) { exclude("output","请核对保留输出及引用设置"); continue; }
    const linked = runtime.materialKnowledgeCoverages
      .filter((c) => ids.includes(c.nodeId) || c.nodeId === point)
      .map((c) => c.materialId);
    tasks.push({
      ...settings.data,
      ...(contract ? {outputContract:contract.data} : {}),
      id: a.id,
      courseId: runtime.course.id,
      courseTitle: runtime.course.title,
      title: a.title,
      description: a.description,
      requirements: a.requirements,
      acceptanceCriteria: a.acceptanceCriteria,
      expectedOutput: a.expectedOutput,
      ...(general ? {mode:"instruction" as const} : {}),
      workflowTemplateId: general ? "" : a.workflowTemplateId || "contract-"+a.id,
      ...(point ? {practicePointId:point} : {}),
      knowledge: ids.map((id) => ({ id, title: titles.get(id)! })),
      materials: runtime.materials
        .filter((m) => linked.includes(m.id))
        .map((m) => ({
          title: m.title, version:materialVersions[m.id]??1,
          content: m.segments
            .flatMap((s) => [
              s.title,
              s.content?.lead,
              ...(s.content?.paragraphs ?? []),
              ...(s.content?.bullets ?? []),
              s.content?.code,
            ])
            .filter(Boolean)
            .join("\n"),
        })),
      prerequisites: runtime.assignmentDependencies
        .filter((d) => d.targetAssignmentId === a.id && d.strength === "hard")
        .map((d) => d.sourceAssignmentId),
    });
  }
  return { tasks, excluded };
}
export type SavedCourseDraft = {
  state: CourseAuthoringDraftState;
  previewRuntime: CourseRuntimeData;
};
const id = z.string().min(1).max(180);
const node = z
  .object({
    id,
    label: z.string(),
    type: id,
    config: z.record(z.string(), z.json()),
    inputs: z.record(z.string(), z.json()),
    writes: z.record(z.string(), z.string()),
  })
  .passthrough();
const definition = z
  .object({
    schemaVersion: z.literal("2.0"),
    workflowId: id,
    revision: z.number().int(),
    name: id,
    entryNodeId: id,
    nodes: z.array(node).min(1).max(600),
    transitions: z
      .array(z.object({ id, from: id, to: id, outlet: id }))
      .max(1500),
    inputSchema: z.record(z.string(), z.json()),
    outputSchema: z.record(z.string(), z.json()),
  })
  .passthrough();
const stamp = z.iso.datetime({ offset: true });
const runSchema = z.object({
  selfReview:reportSchema.optional(),
  caseId: id,
  runId: z.uuid(),
  startedAt: stamp,
  finishedAt: stamp,
  input: z.json(),
  output: z.json(),
  references: z.array(definition).max(100),
  document: z.object({
    definition,
    editor: z
      .object({
        nodes: z.record(
          z.string(),
          z.object({ x: z.number(), y: z.number() }).passthrough(),
        ),
        edges: z.record(z.string(), z.json()),
      })
      .passthrough(),
  }),
  steps: z
    .array(
      z
        .object({
          stepId: id,
          nodeId: id,
          runId: id,
          invocation: z.number().int(),
          attempt: z.number().int(),
          status: id,
          input: z.json().optional(),
          output: z.json().optional(),
        })
        .passthrough(),
    )
    .min(1)
    .max(2000),
});
export const maxClassSubmissionRuns = 12;

export function validateClassRuns(task: PracticeTask, value: unknown, releaseId?:string) {
  if (Buffer.byteLength(JSON.stringify(value ?? null)) > 1024 * 1024)
    throw new ApiError(
      413,
      "too_large",
      "选中的运行超过 1 MiB，请缩短节点输出后重新运行。",
    );
  const parsed = z.array(runSchema).min(1).max(maxClassSubmissionRuns).safeParse(value);
  if (!parsed.success)
    throw new ApiError(
      422,
      "invalid_run",
      "运行记录不完整，请重新运行后选择。",
    );
  requireSafeSubmission(value);
  const runs = (parsed.data as unknown as PracticeRun[]).map(submissionRun);
  if (runs.some(run => run.document.definition.workflowId !== runs[0].document.definition.workflowId))
    throw new ApiError(422, "mixed_workflows", "请选择同一个工作流的案例运行。");
  if (
    new Set(runs.map((r) => r.runId)).size !== runs.length ||
    runs.length < task.minimumRuns ||
    missingPracticeCases(task, runs).length
  )
    throw new ApiError(
      422,
      "incomplete_cases",
      "请覆盖全部指定案例，并选够要求的不同运行。",
    );
  const first=executionShape(runs[0].document.definition,runs[0].references)
  if(task.rubric && runs.length!==task.cases.length)throw new ApiError(422,"extra_run","每个案例仅提交当前版本的一次运行。")
  for (const run of runs) {
    const sample = task.cases.find((c) => c.id === run.caseId);
    if (
      !sample ||
      !sameCaseInput(sample.input,run.input,sameInput) ||
      Date.parse(run.finishedAt) < Date.parse(run.startedAt) ||
      run.steps.some((s) => s.runId !== run.runId) ||
      new Set(run.steps.map((s) => s.stepId)).size !== run.steps.length
    )
      throw new ApiError(
        422,
        "changed_run",
        "测试输入或节点记录与选中的运行不一致。",
      );
    const r=task.rubric, report=run.selfReview
    if(!r){delete run.selfReview;continue}
    if(!report||report.caseId!==sample.id||report.runId!==run.runId||!releaseId||report.releaseId!==releaseId||
       !sameInput(first,executionShape(run.document.definition,run.references)))throw new ApiError(422,"invalid_report","报告与任务或工作流版本不一致。")
    const rules=ruleMarks(r,sample,run.output)
    const ai=r.criteria.filter(c=>c.method==="ai")
    const supplied=report.marks.filter(m=>ai.some(c=>c.id===m.id))
    if(report.status==="complete" && !checkMarks(ai,supplied,run.output))throw new ApiError(422,"invalid_review","请检查学生自评依据。")
    const complete=!ai.length||report.status==="complete"
    const marks=complete?[...rules,...supplied]:rules
    const grade=complete?calculate(r,marks):null
    run.selfReview={...report,marks,status:complete?"complete":"pending",score:grade?.score,passed:grade?.passed}
    if(!grade){delete run.selfReview.score;delete run.selfReview.passed}
  }
  const projected = workflowSecretProjection(runs);
  if (!sameInput(projected, runs))
    throw new ApiError(
      422,
      "sensitive_run",
      "运行记录含有凭据或私密配置，请移除后重新运行。",
    );
  return { runs, metrics: practiceMetrics(runs) };
}

const answerSchema = z.strictObject({
  version:z.literal(2),
  response:z.strictObject({
    kind:z.literal("answer"),
    text:z.string().trim().min(1).max(12000).refine(text => !text.includes("\0")),
  }),
});

export function readAnswerArtifact(raw:unknown) {
  const result = answerSchema.safeParse(raw);
  if (!result.success) throw new ApiError(422,"invalid_answer","请提交 1 至 12000 字的文字或链接。");
  const {text} = result.data.response;
  requireSafeSubmission(result.data);
  for (const match of text.matchAll(/(?:^链接：[ \t]*(\S*)|\b(https?:\/\/\S+))/gim)) {
    try {
      const url = new URL(match[1] ?? match[2]);
      if (!["http:","https:"].includes(url.protocol) || url.username || url.password) throw Error();
    } catch {
      throw new ApiError(422,"invalid_answer_url","请使用不含账号和密码的 HTTP 或 HTTPS 链接。");
    }
  }
  return result.data;
}
