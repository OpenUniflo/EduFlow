import {isDeepStrictEqual} from "node:util";
import { linkedWorkSchema } from "../../src/features/course/practice/linkedAnswer.js";
import { z } from "zod";
import {resultResponse} from "../../src/features/course/practice/resultDelivery.js";
import { definitionResponse } from "../../src/features/course/practice/definitionDelivery.js";
import type { AssignmentResponse, PerformanceOutcome } from "../../src/shared/learning/assignmentAttempt.js";

// Strip server-computed hashes when comparing a stored snapshot with a retry.
const browserReferences = z.array(z.object({
  workflowId:z.string().min(1).max(160), revision:z.number().int().positive(),
  name:z.string().min(1).max(160), environmentRef:z.literal("browser"),
  definition:z.record(z.string(),z.json()),
})).min(1).max(32).optional();

const caseResults = z.array(z.strictObject({
  runId: z.uuid(), caseId: z.string().min(1).max(100), name: z.string().min(1).max(120),
  revision: z.number().int().positive(), output: z.json(),
})).min(1).max(12).optional();

type Row = Record<string, unknown>;
export type RuleEvaluation = { outcome: PerformanceOutcome; score?: number; feedback: { code: string; message: string }; evaluatorKind: "rule" | "manual" };

const object = (value: unknown): Row | null => value && typeof value === "object" && !Array.isArray(value) ? value as Row : null;

function parseCoreResponse(value: unknown): AssignmentResponse | null {
  const response = object(value);
  if (response?.kind === "trace" && typeof response.selectedStepId === "string" && response.selectedStepId.trim()) return { kind: "trace", selectedStepId: response.selectedStepId };
  if (response?.kind === "answer" && (response.text == null || typeof response.text === "string") && (String(response.text ?? "").trim() || (Array.isArray(response.attachmentSourceIds) && response.attachmentSourceIds.length))) return { kind: "answer", text: String(response.text ?? "").trim() };
  if (response?.kind === "code") {
    const ids = response.attachmentSourceIds;
    if (ids != null && (!Array.isArray(ids) || ids.length > 5 || !ids.every(id => typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) || new Set(ids).size !== ids.length)) return null;
    if ((response.code != null && typeof response.code !== 'string') || (response.fileName != null && typeof response.fileName !== 'string')) return null;
    if (!String(response.code ?? "").trim() && !(Array.isArray(ids) && ids.length)) return null;
    return { kind:"code", code:typeof response.code === "string" ? response.code : undefined, fileName:typeof response.fileName === "string" ? response.fileName : undefined, ...(Array.isArray(ids) ? { attachmentSourceIds:ids as string[] } : {}) };
  }
  if (response?.kind === "workflow" && typeof response.runId === "string" && response.runId.trim()) {
    const stored = object(response.workflowSnapshot);
    const artifact = object(response.browserArtifact ?? (stored?.origin === "browser" ? stored : undefined));
    if (artifact) {
      const definition = object(artifact.definition);
      if (!definition || typeof artifact.workflowId !== "string" || typeof artifact.templateId !== "string" ||
        typeof artifact.name !== "string" || artifact.name.length > 120 || typeof artifact.revision !== "number" ||
        !Number.isInteger(artifact.revision) || artifact.revision < 1 || !("output" in artifact) ||
        definition.workflowId !== artifact.workflowId || definition.revision !== artifact.revision) return null;
      const parsed = caseResults.safeParse(artifact.caseResults);
      const references = browserReferences.safeParse(artifact.references);
      if (!parsed.success || !references.success) return null;
      const {courseRevision, actionRunId} = artifact;
      if ([courseRevision, actionRunId].some(id => id !== undefined && (typeof id !== "string" || !id.trim() || id.length > 256))) return null;
      return { kind: "workflow", runId: response.runId, browserArtifact: {
        ...(references.data ? {references: references.data} : {}),
        ...(parsed.data ? {caseResults: parsed.data} : {}),
        ...(typeof courseRevision === "string" ? {courseRevision} : {}),
        ...(typeof actionRunId === "string" ? {actionRunId} : {}),
        workflowId: artifact.workflowId, templateId: artifact.templateId,
        name: artifact.name, revision: artifact.revision, definition, output: artifact.output } };
    }
    if (response.browserArtifact !== undefined) return null;
    return { kind: "workflow", runId: response.runId };
  }
  return null;
}

export function parseAssignmentResponse(value: unknown,stored=false): AssignmentResponse | null {
  const source=object(value);const ids=source?.attachmentSourceIds;
  if(source && "linkedWork" in source){
    const linked=linkedWorkSchema.safeParse(source.linkedWork);
    if(!linked.success || !isDeepStrictEqual(linked.data,source.linkedWork) ||
       source.kind!=="answer" || typeof source.text!=="string" || !source.text.trim() ||
       (!stored && Object.keys(source).some(key=>!["kind","text","linkedWork"].includes(key))))return null;
    return {kind:"answer",text:source.text.trim(),linkedWork:linked.data};
  }
  const snapshot=stored ? object(source?.workflowSnapshot) : null;
  if((snapshot?.delivery==="results" || snapshot?.delivery==="proofs") && snapshot.origin==="browser")
    return resultResponse.safeParse({kind:source?.kind,runId:source?.runId,resultArtifact:snapshot.selectedResults}).data??null;
  if(source?.resultArtifact!==undefined)return resultResponse.safeParse(value).data??null;
  if(snapshot?.delivery==="definition" && snapshot.origin==="browser"){
    // Compare the original reviewed fields, excluding server-only hashes.
    const {origin:_,definitionHash:__,references,...artifact}=snapshot;
    const children=browserReferences.safeParse(references);
    if(!children.success)return null;
    return definitionResponse.safeParse({kind:source?.kind,browserArtifact:{
      ...artifact,...(children.data?{references:children.data}:{}),
    }}).data??null;
  }
  if(object(source?.browserArtifact)?.delivery!==undefined){
    const parsed=definitionResponse.safeParse(value);
    return parsed.success && isDeepStrictEqual(parsed.data,value)?parsed.data:null;
  }
  if(ids!=null&&(!Array.isArray(ids)||ids.length>4||!ids.every(id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))||new Set(ids).size!==ids.length))return null;
  const response=parseCoreResponse(value);
  return response?{...response,...(Array.isArray(ids)?{attachmentSourceIds:ids as string[]}:{})}:null;
}

export function evaluateAssignmentResponse(assignment: Row, response: AssignmentResponse): RuleEvaluation {
  const experience = object(assignment.experience);
  const type = typeof experience?.type === "string" ? experience.type : assignment.mode === "workflow" ? "workflow" : "answer";
  if (type === "trace") {
    // P2 removed the trace answer editor. A trace record edited through the
    // unified file/link practice is recorded as an open response for the
    // evaluator instead of being failed by a client-shaped rule.
    if (response.kind === "code") return { outcome: "pending", feedback: { code: "manual_review_required", message: "The file/link response is recorded and requires teacher review." }, evaluatorKind: "manual" };
    if (response.kind !== "trace" || typeof experience?.faultyStepId !== "string") return { outcome: "failed", score: 0, feedback: { code: "trace_response_invalid", message: "Trace response does not match the published validator." }, evaluatorKind: "rule" };
    const passed = response.selectedStepId === experience.faultyStepId;
    return { outcome: passed ? "passed" : "failed", score: passed ? 1 : 0, feedback: { code: passed ? "trace_root_cause_found" : "trace_root_cause_missed", message: passed ? "The earliest failing step was identified." : "Review the trace and locate the earliest failing step." }, evaluatorKind: "rule" };
  }
  if ((type === "answer" && response.kind !== "answer") || (type === "code" && response.kind !== "code") || (type === "workflow" && response.kind !== "workflow")) return { outcome: "failed", score: 0, feedback: { code: "response_kind_mismatch", message: "提交内容与这项实践任务的要求不符。" }, evaluatorKind: "rule" };
  return { outcome: "pending", feedback: { code: "manual_review_required", message: "The response is recorded and requires teacher review." }, evaluatorKind: "manual" };
}
