import {z} from "zod";
import {readWorkArtifact} from "@/features/course/classroom/workArtifact";
import type {PracticeDelivery} from "@/features/course/classroom/model";
import {checkSelectedSubmission,selectedReceipt} from "@/features/course/practice/resultDelivery";
import {projectedDelivery} from "@/features/course/practice/resultContract";
import {definitionConfirmation} from "@/features/course/practice/definitionDelivery";
import {linkedWorkSchema,confirmAnswerWork} from "@/features/course/practice/linkedAnswer";
import {inputOperation,matchesSource,submissionReferences} from "@/features/course/learningPoints/outputContract";
import {compatibleInput,workflowCopyId} from "@/features/course/learningPoints/outputSnapshot";
import {inputDigest,type RunBinding} from "@/features/course/learningPoints/runBinding";
import {assertSubmissionSafe} from "@/shared/learning/submissionPrivacy";
import type {Entry,Output} from "@/demo/preview/classroom/edition";

export type HandIn = {requestId:string;releaseId:string;artifact:unknown;inputs?:Record<string,string>;
  confirmation?:string;run?:RunBinding|RunBinding[]};

const answerArtifact=z.strictObject({version:z.literal(2),response:z.strictObject({
  kind:z.literal("answer"),text:z.string().trim().min(1).max(12000),linkedWork:linkedWorkSchema.optional(),
})});

// Only freeze versions the current delivery can read. The course tree's milestone
// links are never a source of permissions or required input fields.
export async function checkInputs(d:PracticeDelivery,available:Output[],selected:Record<string,string>,
  use:{text?:string;workflowId?:string;revision?:number;run?:HandIn["run"];definition?:boolean}) {
  const links=submissionReferences(d.task.outputContract?.references??[],use.definition?"definition":undefined);
  if(!inputOperation(links,selected).allowed)throw Error("请核对本次所需的输入。");
  const bindings=Array.isArray(use.run)?use.run:use.run?[use.run]:[];
  return Promise.all(Object.entries(selected).map(async ([input,id])=>{
    const link=links.find(l=>l.input===input);
    const row=available.find(o=>o.id===id);
    if(!link || !row || !matchesSource(link,row,d.id) || !compatibleInput(d.task,input,row.body))
      throw Error("所选版本已失效，请重新选择。");
    const {task_id,output_id,body,version}=row;
    if(body.type==="workflow"){
      if(use.workflowId!==workflowCopyId(d.id,id))throw Error("请使用所选工作流的副本。");
    }else if(use.text!==undefined){
      if(!use.text.includes(String(body.value)))throw Error("请先将所选版本的原文加入回答。");
    }else{
      const digest=await inputDigest(body.value);
      if(!bindings.length || bindings.some(b=>b.fields[input]?.snapshot!==id || b.fields[input].digest!==digest ||
        (use.workflowId && (b.workflowId!==use.workflowId || b.revision!==use.revision))))
        throw Error("请按本次输入重新运行案例。");
    }
    return {input,task_id,output_id,body,version};
  }));
}

export async function handIn(owner:string,d:PracticeDelivery,b:HandIn,available:Output[]):Promise<
  Pick<Entry,"response"|"artifact"|"selectedResults"|"work"|"inputs">> {
  const {task,id:deliveryId,releaseId}=d;
  const {artifact,inputs={},run}=b;
  const context={owner,task,deliveryId,releaseId,inputs};
  if(task.mode==="instruction"){
    const {response}=answerArtifact.parse(artifact);
    assertSubmissionSafe(response);
    if(response.linkedWork){
      const {confirmation,...work}=response.linkedWork;
      if(confirmation!==await confirmAnswerWork(context,response.text,work))throw Error("请重新核对关联作品。");
    }
    return {response,inputs:await checkInputs(d,available,inputs,{text:response.text})};
  }
  const projected=projectedDelivery(task.submissionMode);
  const definition=task.submissionMode==="definition";
  const checked=projected?await checkSelectedSubmission(artifact,task,{...context,bindings:run}):readWorkArtifact(artifact,task);
  if(definition && (run || b.confirmation!==await definitionConfirmation(owner,task,inputs,{deliveryId,releaseId,artifact:checked})))
    throw Error("请重新核对作品版本。");
  if(checked.caseResults && Object.keys(inputs).length && (!Array.isArray(run) || run.length!==checked.caseResults.length ||
    checked.caseResults.some(c=>!run.some(r=>r.runId===c.runId && r.caseId===c.caseId))))
    throw Error("案例与运行记录不一致。");
  const work={workflowId:checked.workflowId,revision:checked.revision};
  const pinned=await checkInputs(d,available,inputs,{...work,run,definition});
  return checked.version===3 ? {work,selectedResults:selectedReceipt(checked)} : {work,artifact:checked,inputs:definition?undefined:pinned};
}
