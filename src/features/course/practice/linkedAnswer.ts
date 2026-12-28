import { z } from "zod";
import { assertSubmissionSafe } from "../../../shared/learning/submissionPrivacy.js";
import type { LinkedAnswerWork } from "../../../shared/learning/assignmentAttempt.js";
import { createEditorV2 } from "../../workflow/domain/v2/factory.js";
import { definitionSchemaV2 } from "../../workflow/domain/v2/schema.js";
import type { WorkflowDefinitionV2 } from "../../workflow/domain/v2/types.js";
import { portablePackage } from "../../workflow/domain/v2/workflowPackage.js";
import { MAX_WORKFLOW_REFERENCE_DEPTH, MAX_WORKFLOW_REFERENCE_WORKFLOWS, workflowReferenceInNode, workflowReferenceUsages } from "../../workflow/domain/v2/workflowReferences.js";
import { definitionConfirmation } from "./definitionDelivery.js";

const definition = definitionSchemaV2.strict();
export const linkedWorkSchema = z.strictObject({
  origin:z.enum(["browser","server"]),
  workflowId:z.string().regex(/^[A-Za-z0-9_.:-]{1,160}$/),
  revision:z.number().int().positive(), name:z.string().min(1).max(160),
  definition, references:z.array(definition).max(MAX_WORKFLOW_REFERENCE_WORKFLOWS),
  confirmation:z.string().regex(/^[0-9a-f]{64}$/),
});

export type WorkSelection = Pick<LinkedAnswerWork,"workflowId"|"revision"|"name"|"origin">;
export type AnswerScope = {
  owner:string; task:{courseId:string;id:string}; releaseId:string;
  deliveryId?:string; actionRunId?:string; inputs:Record<string,string>;
};

export function confirmAnswerWork(scope:AnswerScope,text:string,work:Omit<LinkedAnswerWork,"confirmation">) {
  const {owner,task,inputs,...address}=scope;
  return definitionConfirmation(owner,task,inputs,{...address,text,work});
}

// Use the same pinned, credential-free definition projection as a definition
// delivery. Only definitions cross the boundary, never editor data or runs.
export function projectAnswerWork(origin:WorkSelection["origin"],root:WorkflowDefinitionV2,references:WorkflowDefinitionV2[]) {
  const environments=new Map<string,string>();
  function item(source:WorkflowDefinitionV2) {
    const graph=structuredClone(source);
    // Cloud environments are private. Validate the portable graph with local
    // resource slots, then render opaque environment slots on read-only copies.
    if(origin==="server") for(const node of graph.nodes){
      const ref=workflowReferenceInNode(node);
      if(!ref)continue;
      if(!environments.has(ref.environmentRef))environments.set(ref.environmentRef,"环境 "+(environments.size+1));
      node.config.environmentRef="browser";
    }
    return {definition:graph,editor:createEditorV2(graph),resourceHints:[]};
  }
  const pack=portablePackage({format:"eduflow.workflow",version:2,root:item(root),children:references.map(item)},"pinned");
  if(origin==="server") [pack.root,...pack.children].forEach((doc,i)=>{
    const original=i===0?root:references[i-1];
    doc.definition.nodes.forEach((node,index)=>{
      const ref=workflowReferenceInNode(original.nodes[index]);
      if(ref)node.config.environmentRef=environments.get(ref.environmentRef)!;
    });
  });
  const {workflowId,name,revision}=root;
  const work={origin,workflowId,name,revision,definition:pack.root.definition,
    references:pack.children.map(child=>child.definition)};
  assertSubmissionSafe(work,512*1024);
  return work;
}

// Cloud clients independently load the preview. The server resolves the
// closure again from the signed-in owner's immutable revisions on first use.
export async function readCloudAnswerWork(id:string,revision:number,
  read:(id:string,revision:number)=>Promise<{definition:unknown;archived?:boolean}>) {
  const found=new Map<string,WorkflowDefinitionV2>();
  async function load(key:string,v:number,depth:number) {
    const address=JSON.stringify([key,v]);
    if(found.has(address))return;
    if(depth>MAX_WORKFLOW_REFERENCE_DEPTH || found.size>MAX_WORKFLOW_REFERENCE_WORKFLOWS)
      throw Error("关联作品的固定子流程超出限制。");
    const row=await read(key,v);
    const parsed=definition.safeParse(row.definition);
    if(row.archived || !parsed.success || parsed.data.workflowId!==key || parsed.data.revision!==v)
      throw Error("无法读取所选作品版本，请重新选择。");
    found.set(address,parsed.data);
    for(const ref of workflowReferenceUsages(parsed.data))await load(ref.workflowId,ref.revision,depth+1);
  }
  await load(id,revision,0);
  const [root,...children]=found.values();
  return projectAnswerWork("server",root,children);
}
