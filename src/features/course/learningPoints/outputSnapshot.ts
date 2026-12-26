import { z } from "zod";
import { assertSubmissionSafe } from "../../../shared/learning/submissionPrivacy.js";
import { validateSchemaValue } from "../../workflow/domain/v2/validation.js";
import { readWorkArtifact } from "../classroom/workArtifact.js";
import type { PracticeTask } from "../classroom/model.js";
import { fieldKind,fieldSchema } from "./outputContract.js";

const valueShape = z.strictObject({
  type:z.enum(["workflow","text","json"]),
  value:z.json(),
  generatedAt:z.iso.datetime({offset:true}),
  runId:z.uuid().optional(),
  caseId:z.string().min(1).max(100).optional(),
});
export type OutputSnapshot = z.infer<typeof valueShape>;
export type OutputVersion = {
  id:string;delivery_id:string;task_id:string;output_id:string;
  version:number;created_at:string;digest:string;body?:OutputSnapshot|null;
};

function safeData(value:unknown) {
  if (typeof value==="string" && /(?:https?:\/\/[^/\s]+@|(?:^|[?&])(?:password|access_token|api[_-]?key|sig|x-goog-signature)=|^(?:data|file|blob):)/i.test(value))
    throw Error("请移除私密链接或临时地址。");
  if (value && typeof value==="object") {
    for(const [key,child] of Object.entries(value)) {
      if (["constructor","__proto__","prototype"].includes(key)) throw Error("不支持此字段名。");
      safeData(child);
    }
  }
}

/** Never infer data from a workflow definition. Only the selected value and
 * its provenance are included. A local run is not formal learning evidence. */
export function readOutputSnapshot(task:PracticeTask,outputId:string,raw:unknown) {
  const output=task.outputContract?.outputs.find(o=>o.id===outputId);
  const snapshot=valueShape.parse(raw);
  if(!output || output.type!==snapshot.type) throw Error("输出定义已变更。");
  assertSubmissionSafe(snapshot,1024*1024);
  safeData(snapshot.value);
  if (output.type==="workflow") {
    if (task.mode==="instruction" || snapshot.runId || snapshot.caseId) throw Error("请选择工作流版本。");
    readWorkArtifact(snapshot.value,task,"output");
  } else {
    const spec=fieldSchema(task,"output",output.field);
    if(!spec || !validateSchemaValue(spec,snapshot.value).valid ||
      (output.type==="text" && (typeof snapshot.value!=="string" || !snapshot.value.trim())))
      throw Error("输出内容与声明的字段格式不一致。");
    if(task.mode==="instruction") {
      if(snapshot.caseId || snapshot.runId || typeof snapshot.value!=="string" || snapshot.value.length>12000)
        throw Error("请核对文字回答。");
    } else if (!snapshot.runId || !task.cases.some(c=>c.id===snapshot.caseId)) {
      throw Error("请先选择真实运行和指定案例。");
    }
  }
  return snapshot;
}

/** Both keys are server-issued UUIDs. Keep the local document and its child
 * references distinct per consuming delivery and immutable source version. */
export function workflowCopyId(deliveryId:string,versionId:string) {
  return "linked-"+deliveryId+"-"+versionId;
}

/** A version can be authorized yet unsuitable for the consuming field. */
export function compatibleInput(task:Pick<PracticeTask,"id"|"inputSchema"|"mode"|"starter">,key:string,
  body:Pick<OutputSnapshot,"type"|"value">){
  if(body.type==="workflow")return task.mode!=="instruction" && key==="workflow";
  const spec=fieldSchema(task,"input",key);
  if(body.type==="text" && (typeof body.value!=="string" || !body.value.trim()))return false;
  return !!spec && body.type===fieldKind(spec) &&
    validateSchemaValue(spec,body.value).valid;
}

/** User-provided values have no run or workflow identity. The owning learner
 * and delivery come from the same authenticated scope as any saved output. */
export function selfInputSnapshot(task:PracticeTask,input:string,raw:unknown) {
  const body=valueShape.parse(raw);
  validateSelfInput(task,input,body);
  return body;
}

export function validateSelfInput(task:PracticeTask,input:string,
  body:Pick<OutputSnapshot,"type"|"value"|"runId"|"caseId">) {
  const ref=task.outputContract?.references.find(r=>r.input===input);
  if(!ref?.allowSelf || input==="workflow" || body.type==="workflow" || body.runId || body.caseId ||
    (body.type==="text" && (typeof body.value!=="string" || !body.value.trim() || (task.mode==="instruction" && body.value.length>12000))) ||
    !compatibleInput(task,input,body))throw Error("此项不允许自行提供或输入格式不符合要求。");
  assertSubmissionSafe(body,1024*1024);
  safeData(body.value);
}
