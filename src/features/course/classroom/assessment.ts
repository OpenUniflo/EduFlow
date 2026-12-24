import { uploadKeys } from "../../workflow/domain/v2/files.js";
import { z } from "zod";
import type { JsonValue, WorkflowDefinitionV2 } from "../../workflow/domain/v2/types";
import { sameInput, type PracticeSettings, type PracticeCase, type PracticeTask } from "./model.js";

const id = z.string().trim().min(1).max(120);
const dimension = z.object({
  id,
  name: id,
  description: z.string().trim().min(1).max(1500),
  field: z.string().max(300),
  method: z.enum(["exact", "keyword", "ai"]),
  max: z.number().int().min(1).max(100),
  min: z.number().int().min(0).max(100),
});
export const rubricSchema = z
  .object({
    version: z.literal(1),
    source: z.enum(["preset", "choose"]),
    auto: z.boolean(),
    mode: z.enum(["all", "average", "ratio"]),
    cutoff: z.number().int().min(0).max(100),
    ratio: z.number().int().min(1).max(100),
    criteria: z.array(dimension).min(1).max(20),
  })
  .refine(
    (r) =>
      new Set(r.criteria.map((c) => c.id)).size === r.criteria.length &&
      r.criteria.every((c) => c.min <= c.max)
  );
export type Rubric = z.infer<typeof rubricSchema>;
export type Criterion = Rubric["criteria"][number];
export const markSchema = z.object({
  id,
  score: z.number().min(0).max(100),
  quote: z.string().max(500),
  reason: z.string().trim().min(1).max(600),
  suggestion: z.string().max(600),
});
export type Mark = z.infer<typeof markSchema>;
export const reportSchema = z.object({
  status: z.enum(["pending", "complete"]),
  marks: z.array(markSchema).max(20),
  model: z.string().max(200).optional(),
  tokens: z.number().int().nonnegative().optional(),
  generatedAt: z.iso.datetime().optional(),
  version: z.literal(1),
  releaseId: id,
  caseId: id,
  runId: z.uuid(),
  score: z.number().optional(),
  passed: z.boolean().optional(),
});
export type Report = z.infer<typeof reportSchema>;
export function part(output: JsonValue, field: string) {
  if (!field) return output;
  if (
    output &&
    typeof output === "object" &&
    !Array.isArray(output) &&
    Object.prototype.hasOwnProperty.call(output, field)
  )
    return output[field];
  return undefined;
}
export function asText(v: JsonValue | undefined) {
  return v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
}
export function rubricError(r: Rubric, cases: PracticeCase[]) {
  if (!rubricSchema.safeParse(r).success) return "请检查维度名称、评分说明、满分、最低分和通过条件。";
  if (
    !cases.length ||
    cases.length > 12 ||
    new Set(cases.map((c) => c.name.trim())).size !== cases.length ||
    cases.some((c) => !c.name.trim())
  )
    return "请设置 1 至 12 个名称不同的案例。";
  for (const ex of cases)
    for (const c of r.criteria)
      if (c.method !== "ai" && !(c.method==="exact" && uploadKeys(ex.input).length)) {
        const target = part(ex.expected ?? null, c.field);
        if (target == null || !asText(target).trim())
          return "请补全「" + ex.name + "」的「" + c.name + "」预期值。";
      }
  return "";
}
// Preserve placement and textual requirements when reading a pre-feedback task.
export function withoutScores<T extends PracticeSettings>(value:T):T {
  if (!value.rubric) return value;
  const {rubric, ...rest}=value;
  return {...rest, guidance: value.guidance ?? {
    source:rubric.source,
    criteria:rubric.criteria.map(({id,name,description})=>({id,name,description})),
  }} as T;
}
export function publicTask<T extends PracticeSettings>(t:T):T {
  return {
    ...withoutScores(t),
    cases: t.cases.map(({ id, name, description, input }) => ({ id, name, description, input })),
  };
}
export const percent = (x: number) => Math.round(x * 10) / 10;
export function ruleMarks(r: Rubric, ex: PracticeCase, output: JsonValue): Mark[] {
  return r.criteria
    .filter((c) => c.method !== "ai")
    .map((c) => {
      const target = part(ex.expected ?? null, c.field);
      const value = part(output, c.field);
      const selfSelected = c.method==="exact" && uploadKeys(ex.input).length>0;
      const ok = selfSelected ? value!=null && !!asText(value).trim() :
        target != null &&
        value !== undefined &&
        (c.method === "exact" ? sameInput(value, target) : asText(value).includes(asText(target)));
      return {
        id: c.id,
        score: ok ? c.max : 0,
        quote: asText(value).slice(0, 500),
        reason: selfSelected ? (ok?"本机测试已输出此项，内容是否正确由教师核对。":"缺少此项输出，请检查运行结果。") : ok
          ? "符合案例要求。"
          : value === undefined
          ? "输出中缺少指定字段。"
          : c.method === "exact"
          ? "与预期值不一致。"
          : "未包含要求的文字。",
        suggestion: ok
          ? ""
          : "请核对" + (c.field ? "「" + c.field + "」" : "最终输出") + "的来源、内容和格式。",
      };
    });
}
// A field-scoped judge only sees the fields it is grading. Global formatting
// and other fields can be independently checked by the private rules.
export function modelScope(task: PracticeTask, value: JsonValue) {
  const criteria = task.rubric!.criteria.filter((c) => c.method === "ai");
  const whole = criteria.some((c) => !c.field);
  return {
    criteria,
    requirements: whole ? task.expectedOutput : undefined,
    separatelyGraded: task.rubric!.criteria
      .filter((c) => c.method !== "ai")
      .map(({ field, name }) => ({ field, name })),
    output: whole ? value : Object.fromEntries(criteria.map((c) => [c.field, part(value, c.field)])),
  };
}
export function checkMarks(criteria: Criterion[], marks: Mark[], output: JsonValue) {
  return (
    marks.length === criteria.length &&
    criteria.every((c) => {
      const m = marks.find((v) => v.id === c.id);
      if (!m || m.score < 0 || m.score > c.max || percent(m.score) !== m.score) return false;
      if (c.method !== "ai") return true;
      const actual = asText(part(output, c.field));
      return (
        (m.score === 0 || !!m.quote.trim()) &&
        actual.includes(m.quote) &&
        (m.score === c.max || !!m.suggestion.trim())
      );
    })
  );
}
export function calculate(r: Rubric, marks: Mark[]) {
  const total = r.criteria.reduce((a, c) => a + c.max, 0);
  const score = percent((100 * marks.reduce((a, m) => a + m.score, 0)) / total);
  const minimum = r.criteria.every((c) => (marks.find((m) => m.id === c.id)?.score ?? -1) >= c.min);
  return { score, minimum, passed: minimum && score >= r.cutoff };
}
export function aggregate(r: Rubric, reports: Report[], count: number) {
  const grades = reports.filter((t) => t.status === "complete").map((t) => calculate(r, t.marks));
  const passedCount = grades.filter((g) => g.passed).length;
  const average = grades.length ? percent(grades.reduce((a, g) => a + g.score, 0) / grades.length) : null;
  const passed =
    grades.length !== count || !count
      ? null
      : r.mode === "ratio"
      ? passedCount * 100 >= r.ratio * count
      : r.mode === "average"
      ? average !== null && average >= r.cutoff && grades.every((g) => g.minimum)
      : passedCount === count;
  return { passedCount, average, passed, graded: grades.length };
}
export function ruleText(r: Rubric, count: number) {
  const a =
    r.mode === "average"
      ? count + " 个案例的平均分至少 " + r.cutoff + " 分。"
      : r.mode === "ratio"
      ? count +
        " 个案例中至少 " +
        Math.ceil((count * r.ratio) / 100) +
        " 个通过，每个通过案例至少 " +
        r.cutoff +
        " 分。"
      : "每个案例至少 " + r.cutoff + " 分。";
  const items = r.criteria.filter((c) => c.min > 0).map((c) => "「" + c.name + "」至少 " + c.min + " 分");
  return (
    a +
    (items.length
      ? (r.mode === "ratio" ? "通过的案例还需满足" : "每例还需满足") + items.join("、") + "。"
      : "")
  );
}
export function executionShape(def: WorkflowDefinitionV2, refs: WorkflowDefinitionV2[]) {
  const {
    workflowId,
    inputSchema,
    outputSchema,
    state,
    entryNodeId,
    nodes,
    transitions,
    outputBindings,
    policy,
    requiredCapabilities,
  } = def;
  return {
    workflowId,
    inputSchema,
    outputSchema,
    state,
    entryNodeId,
    nodes,
    transitions,
    outputBindings,
    policy,
    requiredCapabilities,
    refs: refs.slice().sort((a, b) => a.workflowId.localeCompare(b.workflowId) || a.revision - b.revision),
  };
}
export function stableJson(value: unknown) {
  return JSON.stringify(value, (_, v) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]])
        )
      : v
  );
}
export function defaultRubric(): Rubric {
  return {
    version: 1,
    source: "preset",
    auto: true,
    mode: "all",
    cutoff: 80,
    ratio: 50,
    criteria: [
      {
        id: crypto.randomUUID(),
        name: "输出质量",
        description: "结合题目要求，检查最终输出是否准确、完整。",
        field: "",
        method: "ai",
        max: 100,
        min: 0,
      },
    ],
  };
}
