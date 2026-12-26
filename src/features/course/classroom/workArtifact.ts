import {projectedDelivery,requiredCases,projectFields,validResultFields,type FieldSelection} from "../practice/resultContract.js";
import { z } from "zod";
import { assertSubmissionSafe } from "../../../shared/learning/submissionPrivacy.js";
import { obj, caseSchema, sameCaseInput } from "../../workflow/domain/v2/files.js";
import { validateSchemaValue } from "../../workflow/domain/v2/validation.js";
import { maxPackageBytes, portablePackage, type WorkflowPackage } from "../../workflow/domain/v2/workflowPackage.js";
import { stableJson } from "./assessment.js";
import {caseSelectionComplete,sameInput,type PracticeRun,type PracticeTask} from "./model.js";

export const declaration=z.strictObject({
  caseId:z.string().min(1).max(100),runId:z.uuid(),name:z.string().min(1).max(120),
  revision:z.number().int().positive(),output:z.record(z.string(),z.json()).nullable(),
});
export type RunDeclaration=z.infer<typeof declaration>;

export interface WorkArtifact {
  caseResults?:RunDeclaration[];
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
  caseResults:z.array(declaration).min(1).max(12).optional(),
}).strict();

// Both sides validate exactly the projection shown to the learner. Never accept a
// private document and silently strip unknown fields only after it crossed the wire.
export function readWorkArtifact(value: unknown, task: Pick<PracticeTask,"submissionMode"|"cases"|"minimumRuns"|"outputSchema"|"resultFields"|"includeDefinition">, purpose:"submission"|"output"="submission"): WorkArtifact {
  const raw = envelope.safeParse(value);
  if (!raw.success) throw Error("请刷新后重新选择工作流作品。");
  const { pack: candidate, ...source } = raw.data;
  const rows=source.caseResults;
  if(purpose==="submission" && (task.submissionMode==="runs" || projectedDelivery(task.submissionMode)) ? !rows || !caseSelectionComplete(task,rows,
    (row,sample)=>row.name===sample.name && row.revision===source.revision) ||
    (task.submissionMode==="runs" ? rows.some(row=>row.output!==null) : !validResultFields(task,rows)) : rows!==undefined)
    throw Error("请按当前作品版本提交所有指定案例，并满足最低运行次数。");
  assertSubmissionSafe(value, maxPackageBytes);
  const pinned=purpose==="submission" && (task.submissionMode==="definition" || projectedDelivery(task.submissionMode));
  const pack = portablePackage(candidate,pinned?"pinned":"component");
  if (pack.version !== 2 || stableJson(pack) !== stableJson(candidate))
    throw Error("工作流含本机连接或未识别的内容，请检查后重试。");
  const def = pack.root.definition;
  if(pinned && (source.workflowId!==def.workflowId || source.revision!==def.revision))
    throw Error("作品标识或固定版本与确认内容不一致。");
  if (!task.cases.every(c => validateSchemaValue(caseSchema(def.inputSchema, c.input), c.input).valid))
    throw Error("作品输入字段与课堂案例不匹配。");
  const expected = task.outputSchema;
  if (expected) {
    const actual = def.outputSchema;
    if(task.submissionMode==="results" && !sameInput(expected,actual))throw Error("作品输出结构与发布时的结果字段不一致。");
    const fields = obj(actual.properties);
    if ((expected.type && actual.type !== expected.type) ||
        Object.entries(obj(expected.properties)).some(([k, spec]) => {
          const provided = fields[k];
          return !Object.prototype.hasOwnProperty.call(fields,k) || !provided || (obj(spec).type && obj(provided).type !== obj(spec).type);
        })) throw Error("作品输出字段与任务要求不匹配。");
  }
  return {...source, pack};
}

// The browser can declare local runs, never attest a grade. Select the
// minimum set of successful case records for this work, release and input.
export function caseDeclarations(task:PracticeTask,work:Pick<WorkArtifact,"workflowId"|"revision">,
  runs:readonly PracticeRun[],inputs:Record<string,string>,releaseId:string,selection:FieldSelection=new Set()){
  if(task.submissionMode!=="runs" && !projectedDelivery(task.submissionMode))return;
  const candidates=new Map<string,RunDeclaration>();
  const latest=new Map<string,RunDeclaration>();
  const samples=new Map(requiredCases(task).map(c=>[c.id,c]));
  for(const row of [...runs].sort((a,b)=>Date.parse(b.finishedAt)-Date.parse(a.finishedAt))){
    const def=row.document.definition;
    const sample=samples.get(row.caseId);
    if(!sample || def.workflowId!==work.workflowId || def.revision!==work.revision ||
       ("releaseId" in row && row.releaseId!==releaseId) ||
       !sameInput(row.outputInputs??{},inputs) || !sameCaseInput(sample.input,row.input,sameInput) ||
       candidates.has(row.runId))continue;
    const proof={caseId:row.caseId,name:sample.name,revision:def.revision,runId:row.runId,output:null};
    candidates.set(row.runId,proof);
    if(!latest.has(row.caseId))latest.set(row.caseId,proof);
  }
  const selected=new Set(latest.values());
  for(const candidate of candidates.values()){
    if(selected.size>=task.minimumRuns)break;
    selected.add(candidate);
  }
  const proofs=[...selected];
  if(task.submissionMode==="results" && caseSelectionComplete(task,proofs,()=>true)){
    for(const row of latest.values()){
      const run=runs.find(r=>r.runId===row.runId)!;
      row.output=projectFields(task,row.caseId,run.output,selection);
    }
  }
  return proofs;
}
