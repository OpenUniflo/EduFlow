import { z } from "zod";
import { assertSubmissionSafe } from "../../../shared/learning/submissionPrivacy.js";
import { obj, caseSchema } from "../../workflow/domain/v2/files.js";
import { validateSchemaValue } from "../../workflow/domain/v2/validation.js";
import { maxPackageBytes, portablePackage, type WorkflowPackage } from "../../workflow/domain/v2/workflowPackage.js";
import { stableJson } from "./assessment.js";
import type { PracticeTask } from "./model.js";

export interface WorkArtifact {
  version: 1;
  workflowId: string;
  revision: number;
  pack: WorkflowPackage;
}

const envelope = z.object({
  version: z.literal(1),
  workflowId: z.string().regex(/^[A-Za-z0-9_.:-]{1,160}$/),
  revision: z.number().int().positive(),
  pack: z.unknown(),
}).strict();

// Both sides validate exactly the projection shown to the learner. Never accept a
// private document and silently strip unknown fields only after it crossed the wire.
export function readWorkArtifact(value: unknown, task: PracticeTask): WorkArtifact {
  const raw = envelope.safeParse(value);
  if (!raw.success) throw Error("请刷新后重新选择工作流作品。");
  const { pack: candidate, ...source } = raw.data;
  assertSubmissionSafe(value, maxPackageBytes);
  const pack = portablePackage(candidate);
  if (pack.version !== 2 || stableJson(pack) !== stableJson(candidate))
    throw Error("工作流含本机连接或未识别的内容，请检查后重试。");
  const def = pack.root.definition;
  if (!task.cases.every(c => validateSchemaValue(caseSchema(def.inputSchema, c.input), c.input).valid))
    throw Error("作品输入字段与课堂案例不匹配。");
  const expected = task.outputSchema;
  if (expected) {
    const actual = def.outputSchema;
    const fields = obj(actual.properties);
    if ((expected.type && actual.type !== expected.type) ||
        Object.entries(obj(expected.properties)).some(([k, spec]) => {
          const provided = fields[k];
          return !Object.prototype.hasOwnProperty.call(fields,k) || !provided || (obj(spec).type && obj(provided).type !== obj(spec).type);
        })) throw Error("作品输出字段与任务要求不匹配。");
  }
  return {...source, pack};
}
