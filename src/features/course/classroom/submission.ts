import type { PracticeRun } from "./model.js";
import type { WorkflowDefinitionV2, JsonValue } from "../../workflow/domain/v2/types.js";
import { isRef, localFileUsed, portableFiles } from "../../workflow/domain/v2/files.js";
import { assertSubmissionSafe } from "../../../shared/learning/submissionPrivacy.js";

export function submissionInput(input: JsonValue): JsonValue {
  if (isRef(input) || (Array.isArray(input) && input.length && input.every(isRef))) return localFileUsed;
  if (Array.isArray(input)) return input.map(submissionInput);
  if (!input || typeof input !== "object") return input;
  return Object.fromEntries(Object.entries(input).map(([key, value]) => [key, submissionInput(value)]));
}

function publicDefinition(definition: WorkflowDefinitionV2): WorkflowDefinitionV2 {
  const {schemaVersion,workflowId,revision,name,description,inputSchema,outputSchema,state,entryNodeId,
    nodes,transitions,outputBindings,policy,requiredCapabilities} = definition;
  return portableFiles({schemaVersion,workflowId,revision,name,description,inputSchema,outputSchema,state,entryNodeId,
    nodes:nodes.map(({id,label,type,typeVersion,config,inputs,writes})=>({id,label,type,typeVersion,config,inputs,writes})),
    transitions:transitions.map(({id,from,outlet,to})=>({id,from,outlet,to})),outputBindings,policy,requiredCapabilities});
}

// One projection for the review dialog, the wire format and the stored snapshot.
// No step inputs/outputs, credentials, traces, model messages or tool payloads.
export function submissionRun(run: PracticeRun): PracticeRun {
  const { caseId, runId, startedAt, finishedAt, output, selfReview } = run;
  const {schemaVersion,workflowId,editorRevision,definitionRevision,graphs,resultPresentation,nodes,edges,viewport} = run.document.editor;
  return {
    caseId,runId,startedAt,finishedAt,input:submissionInput(run.input),output,
    ...(selfReview ? {selfReview} : {}),
    document: {definition:publicDefinition(run.document.definition),
      editor:portableFiles({schemaVersion,workflowId,editorRevision,definitionRevision,graphs,resultPresentation,nodes,edges,viewport})},
    references:run.references.map(publicDefinition),
    steps:run.steps.map(({stepId,nodeId,runId,invocation,attempt,status,modelUsage}) => ({
      stepId,nodeId,runId,invocation,attempt,status,
      ...(modelUsage ? {modelUsage: {inputTokens:modelUsage.inputTokens,outputTokens:modelUsage.outputTokens,totalTokens:modelUsage.totalTokens}} : {}),
    })),
  };
}

export function projectRuns(runs: PracticeRun[]) {
  const projected = runs.map(submissionRun);
  assertSubmissionSafe(projected);
  return projected;
}
