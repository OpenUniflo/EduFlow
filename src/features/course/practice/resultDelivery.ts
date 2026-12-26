import {z} from "zod";
import {assertSubmissionSafe} from "../../../shared/learning/submissionPrivacy.js";
import type {SelectedResultReceipt,WorkflowVersionProof} from "../../../shared/learning/assignmentAttempt.js";
import {workflowReferenceInNode} from "../../workflow/domain/v2/workflowReferences.js";
import {caseSelectionComplete,sameInput,type PracticeSettings} from "../classroom/model.js";
import {readWorkArtifact,declaration,type WorkArtifact} from "../classroom/workArtifact.js";
import {inputDigest} from "../learningPoints/runBinding.js";
import {definitionConfirmation} from "./definitionDelivery.js";
import {projectedDelivery,validResultFields} from "./resultContract.js";

const hash=z.string().regex(/^[0-9a-f]{64}$/);
const version=z.strictObject({
  workflowId:z.string().regex(/^[A-Za-z0-9_.:-]{1,160}$/).refine(v=>!(v in Object.prototype) && v!=="prototype"),
  revision:z.number().int().positive(),definitionHash:hash,
  dependencies:z.array(z.number().int().min(0).max(31)).max(32),
});
export const resultArtifactSchema=version.extend({
  version:z.literal(3),referenceVersions:z.array(version).max(32),caseResults:z.array(declaration).min(1).max(12),
  templateId:z.string().min(1).max(256),releaseId:z.string().min(1).max(256),confirmation:hash,
  inputVersions:z.array(z.strictObject({runId:z.uuid(),fields:z.record(z.string(),z.uuid())})).min(1).max(12).optional(),
  pack:z.record(z.string(),z.json()).optional(),
});
export const resultResponse=z.strictObject({kind:z.literal("workflow"),runId:z.uuid(),resultArtifact:resultArtifactSchema});
type Context={
  owner:string;task:{courseId:string;id:string;workflowTemplateId:string};releaseId:string;
  deliveryId?:string;inputs:Record<string,string>;bindings?:unknown;
};

export async function versionProofs(work:WorkArtifact) {
  const {root,children}=work.pack;
  const versions=new Map(children.map(({definition:d},index)=>[d.workflowId+"@"+d.revision,index]));
  const [primary,...referenceVersions]=await Promise.all([root,...children].map(async ({definition})=>{
    const dependencies=new Set<number>();
    for(const node of definition.nodes){
      const link=workflowReferenceInNode(node);
      if(!link)continue;
      const index=versions.get(link.workflowId+"@"+link.revision);
      if(index===undefined)throw Error("找不到指定版本的子流程，请重新保存作品。");
      dependencies.add(index);
    }
    return {workflowId:definition.workflowId,revision:definition.revision,
      definitionHash:await inputDigest(definition),dependencies:[...dependencies]};
  }));
  return {...primary,referenceVersions};
}
function validClosure(root:SelectedResultReceipt){
  const children=root.referenceVersions;
  const seen=new Set<number>(),path=new Set<number>();
  const identities=[root,...children].map(item=>item.workflowId+"@"+item.revision);
  if(new Set(identities).size!==identities.length)return false;
  function visit(current:WorkflowVersionProof):boolean {
    if(new Set(current.dependencies).size!==current.dependencies.length)return false;
    for(const i of current.dependencies){
      if(!children[i] || path.has(i))return false;
      if(seen.has(i))continue;
      seen.add(i);path.add(i);
      if(!visit(children[i]))return false;
      path.delete(i);
    }
    return true;
  }
  return visit(root) && seen.size===children.length;
}

function commitment(context:Context,artifact:unknown){
  const {owner,task,inputs,deliveryId,bindings}=context;
  return definitionConfirmation(owner,task,inputs,{artifact,...(deliveryId?{deliveryId}:{}),...(bindings?{bindings}:{})});
}
export async function unchangedResults(input:unknown,context:Context){
  const {confirmation,...artifact}=resultArtifactSchema.parse(input);
  return confirmation===await commitment(context,artifact);
}
/** The teacher may see the chosen version identifiers per launch. The
 * underlying upstream values and their comparison hashes stay private. */
export function inputVersions(rows:readonly {runId:string}[]|undefined,inputs:Record<string,string>){
  return Object.keys(inputs).length?rows?.map(item=>({runId:item.runId,fields:inputs})):undefined;
}
export async function selectedSubmission(work:WorkArtifact,context:Context & {task:PracticeSettings}){
  const versions=inputVersions(work.caseResults,context.inputs);
  const artifact={
    version:3,templateId:context.task.workflowTemplateId,releaseId:context.releaseId,
    ...await versionProofs(work),caseResults:work.caseResults,...(versions?{inputVersions:versions}:{}),
    ...(context.task.includeDefinition?{pack:work.pack}:{}),
  };
  const submission=resultArtifactSchema.parse({...artifact,confirmation:await commitment(context,artifact)});
  assertSubmissionSafe(submission,512*1024);
  return submission;
}

/** No server lookup of a private document by its claimed ID. A declaration
 * is independently checked against the authorized release, never graded here. */
export async function checkSelectedSubmission(input:unknown,settings:PracticeSettings,context:Context){
  const parsed=resultArtifactSchema.parse(input);
  const {confirmation,...artifact}=parsed;
  if(!projectedDelivery(settings.submissionMode) || artifact.templateId!==context.task.workflowTemplateId ||
    artifact.releaseId!==context.releaseId || !!settings.includeDefinition!==!!artifact.pack ||
    !sameInput(artifact.inputVersions??[],inputVersions(artifact.caseResults,context.inputs)??[]) ||
    !validClosure(artifact) ||
    !caseSelectionComplete(settings,artifact.caseResults,(row,sample)=>row.revision===artifact.revision && sample.name===row.name) ||
    !validResultFields(settings,artifact.caseResults))
    throw Error("结果字段、来源、版本或案例覆盖与任务要求不符。");
  assertSubmissionSafe(parsed,512*1024);
  if(artifact.pack){
    const work=readWorkArtifact({version:1,workflowId:artifact.workflowId,revision:artifact.revision,
      pack:artifact.pack,caseResults:artifact.caseResults},settings);
    const {version:_,templateId:__,releaseId:___,pack:____,caseResults:_____,inputVersions:______,...proof}=artifact;
    if(!sameInput(proof,await versionProofs(work)))throw Error("工作流版本或固定子流程已变化。");
  }
  if(Object.keys(context.inputs).length ? !Array.isArray(context.bindings) : context.bindings!==undefined)
    throw Error("请核对每个案例运行时使用的成果版本。");
  if(confirmation!==await commitment(context,artifact))throw Error("作品、账号或结果已变化，请重新确认。");
  return parsed;
}

/** Only the reviewed projection is exposed, never the replay fingerprint,
 * routing data, upstream bodies, execution history or unselected fields. */
export function selectedReceipt(input:unknown) {
  const {confirmation:_,templateId:__,...receipt}=resultArtifactSchema.parse(input);
  return receipt;
}
