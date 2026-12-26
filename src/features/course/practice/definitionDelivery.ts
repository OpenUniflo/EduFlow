import {z} from "zod";
import type {BrowserSubmissionArtifact} from "../../../shared/learning/assignmentAttempt.js";
import {createEditorV2} from "../../workflow/domain/v2/factory.js";
import {definitionSchemaV2} from "../../workflow/domain/v2/schema.js";
import type {WorkflowDefinitionV2} from "../../workflow/domain/v2/types.js";
import type {PracticeSettings} from "../classroom/model.js";
import {readWorkArtifact,type WorkArtifact} from "../classroom/workArtifact.js";
import {inputDigest} from "../learningPoints/runBinding.js";

const identity=z.string().min(1).max(160);
const document=z.strictObject({
  workflowId:identity,revision:z.number().int().positive(),name:z.string().min(1).max(160),
  definition:definitionSchemaV2.strict(),
});
const reference=document.extend({environmentRef:z.literal("browser")});
export const definitionResponse=z.strictObject({
  kind:z.literal("workflow"),
  browserArtifact:document.extend({
    delivery:z.literal("definition"),templateId:identity,courseRevision:z.string().min(1).max(256),
    confirmation:z.string().regex(/^[0-9a-f]{64}$/),
    actionRunId:z.uuid().optional(),references:z.array(reference).min(1).max(32).optional(),
  }),
});

function item(definition:WorkflowDefinitionV2) {
  const {workflowId,revision,name}=definition;
  return {workflowId,revision,name,definition};
}

/** A consistency check over the exact selection. The server independently
 * authorizes this actor, release and every referenced upstream version. */
export function definitionConfirmation(owner:string,task:{courseId:string;id:string},inputs:Record<string,string>,content:unknown) {
  return inputDigest({owner,course:task.courseId,task:task.id,inputs,content});
}

/** The platform does not consume editor layouts or resource hints. */
export async function definitionSubmission(work:WorkArtifact,owner:string,task:{courseId:string;id:string;workflowTemplateId:string},
  inputs:Record<string,string>,courseRevision:string,actionRunId?:string) {
  const {root,children}=work.pack;
  const references=children.map(child=>({...item(child.definition),environmentRef:"browser"}));
  const content={
    delivery:"definition",templateId:task.workflowTemplateId,courseRevision,...item(root.definition),
    ...(actionRunId?{actionRunId}:{}),...(references.length?{references}:{}),
  };
  const confirmation=await definitionConfirmation(owner,task,inputs,content);
  return definitionResponse.parse({kind:"workflow",browserArtifact:{...content,confirmation}});
}

/** Both adapters validate the same portable document. Recreate only an
 * ephemeral layout to validate the graph, never look up private work by ID. */
export function verifyDefinitionSubmission(settings:PracticeSettings,artifact:BrowserSubmissionArtifact) {
  const {browserArtifact:parsed}=definitionResponse.parse({kind:"workflow",browserArtifact:artifact});
  function unpack({workflowId,name,revision,definition}:z.infer<typeof document>) {
    if(workflowId!==definition.workflowId || revision!==definition.revision || name!==definition.name)
      throw Error("请核对固定版本和名称。");
    return {definition,editor:createEditorV2(definition),resourceHints:[]};
  }
  const pack={format:"eduflow.workflow",version:2,root:unpack(parsed),children:parsed.references?.map(unpack)??[]};
  readWorkArtifact({version:1,workflowId:parsed.workflowId,revision:parsed.revision,pack},settings);
}
