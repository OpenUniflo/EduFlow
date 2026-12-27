import { z } from "zod";
import type { JsonValue, WorkflowDefinitionV2 } from "../../workflow/domain/v2/types";
import type { PracticeSettings } from "./model.js";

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
export function asText(v: JsonValue | undefined) {
  return v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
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
