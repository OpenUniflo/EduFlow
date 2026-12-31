import { workflowCopyId, type OutputSnapshot } from "../learningPoints/outputSnapshot";
import type { WorkArtifact } from "./workArtifact";
import {pendingNode} from "@/features/workflow/domain/v2/workflowPackage";
import {caseSchema} from "@/features/workflow/domain/v2/files";
import { workflowApiV2 } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import { BrowserWorkflowApi } from "@/features/workflow/browser/BrowserWorkflowApi";
import type { WorkflowDefinitionV2, JsonSchema } from "@/features/workflow/domain/v2/types";
import { validateSchemaValue } from "@/features/workflow/domain/v2/validation";
import {
  executionShape,
  stableJson,
} from "./assessment";

import type { PracticeRun, PracticeDelivery, PracticeTask } from "./model";

export type Attempt = PracticeRun & { releaseId: string; digest: string };
export type Progress = {
  history: Attempt[];
  workflowId?: string;
  lastFailure?:{caseId:string; workflowId:string; revision?:number; digest:string; status:string};
  requestId?: string;
};
export const category = (d: PracticeDelivery) => "practice-review:" + d.id + ":" + d.releaseId;
export function browserApi() {
  if (!(workflowApiV2 instanceof BrowserWorkflowApi)) throw Error("此任务需要在浏览器运行环境中完成。");
  return workflowApiV2;
}
export async function digest(def: WorkflowDefinitionV2, refs: WorkflowDefinitionV2[]) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(stableJson(executionShape(def, refs)))
  );
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}
export function compatible(task: PracticeTask, def: WorkflowDefinitionV2) {
  const ok = task.cases.every((c) => validateSchemaValue(caseSchema(def.inputSchema,c.input), c.input).valid);
  if (!ok) return false;
  const expected = task.outputSchema,
    actual = def.outputSchema;
  if (expected?.type && actual.type && expected.type !== actual.type) return false;
  const fields = (s?: JsonSchema) => (s?.properties ?? {}) as Record<string, JsonSchema>;
  const out = fields(actual);
  return (
    !Object.keys(out).length ||
    Object.entries(fields(expected)).every(
      ([k, s]) =>
        Object.prototype.hasOwnProperty.call(out, k) && (!s.type || !out[k].type || s.type === out[k].type)
    )
  );
}
export function verifyWorkChoice(task:PracticeTask,document:{archived?:boolean;definition:WorkflowDefinitionV2},id:string,revision?:number) {
  if(document.archived || document.definition.workflowId!==id || revision!==undefined && document.definition.revision!==revision)
    throw Error("作品版本已变化或不可用，请重新选择。");
  if (!compatible(task, document.definition))
    throw Error("工作流的输入或输出字段与本任务不匹配，请选择兼容作品。");
}
export async function inspectWork(task: PracticeTask, id: string,revision?:number) {
  const { document, references } = await browserApi().taskDefinition(id);
  verifyWorkChoice(task,document,id,revision);
  return { pending:[document.definition,...references].some(d=>d.nodes.some(pendingNode)), definition: document.definition, digest: await digest(document.definition, references) };
}
// Older attempts stored their release identity inside the optional evaluation.
export function upgradePractice(previous:Progress):Progress {
  const {history,requestId,workflowId,lastFailure}=previous;
  return {requestId,workflowId,lastFailure,history:history.flatMap(row=>{
    const {selfReview,...attempt}=row;
    if(attempt.releaseId)return [attempt];
    if(!selfReview||selfReview.runId!==row.runId||selfReview.caseId!==row.caseId)return [];
    return [{...attempt,releaseId:selfReview.releaseId}];
  })};
}

/** Resume only this consuming delivery's fork. A second consumer must start
 * from the frozen upstream document, never from the first consumer's edits. */
export async function openOutputWorkflow(delivery:Pick<PracticeDelivery,"task"|"id">,version:string,body:OutputSnapshot) {
  if(body.type!=="workflow") throw Error("请选择工作流成果。");
  const {pack}=body.value as unknown as WorkArtifact;
  if(!compatible(delivery.task,pack.root.definition))
    throw Error("上游工作流与当前实践的输入或输出不匹配。");
  const id=workflowCopyId(delivery.id,version);
  return browserApi().openClassStarter(id,pack.root,pack.children);
}
