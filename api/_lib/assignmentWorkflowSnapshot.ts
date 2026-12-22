import type { SupabaseClient } from "@supabase/supabase-js";
import type { BrowserSubmissionArtifact, AssignmentWorkflowReference, AssignmentWorkflowSnapshot } from "../../src/shared/learning/assignmentAttempt.js";
import { parseResultPresentation } from "../../src/shared/workflow/resultPresentation.js";
import { ApiError } from "./http.js";
import { dataOrThrow } from "./query.js";
import { workflowDigest, workflowProjection, workflowUuid } from "./workflowV2Protocol.js";
import { workflowReferenceEdges, workflowReferenceIssues } from "./workflowV2References.js";
import { workflowRunReferencesDto, type RunReferenceSnapshotProjection, type RunReferenceTargetProjection } from "./workflowV2RunReferences.js";

type Row = Record<string, unknown>;

const MAX_REFERENCE_DEPTH = 8;
const MAX_REFERENCE_TARGETS = 32;
const referenceKey = (workflowId: string, revision: number, environmentRef: string) => `${workflowId}\u0000${revision}\u0000${environmentRef}`;

function objectRow(value: unknown): Row | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : undefined;
}

function invalidSnapshot(message: string) {
  return new ApiError(409, "assignment_workflow_snapshot_invalid", message);
}

function missingSnapshot() {
  return new ApiError(409, "assignment_workflow_snapshot_unavailable", "此运行需要固定版本子流程，但缺少可读取的冻结快照。请重新运行后再提交。");
}

/** Detects a fixed-reference declaration even when its shape is malformed. */
function declaresFixedReference(definition: Row, depth = 0): boolean {
  const nodes = Array.isArray(definition.nodes) ? definition.nodes : [];
  for (const value of nodes) {
    const node = objectRow(value);
    if (node?.type !== "core.subgraph") continue;
    const config = objectRow(node.config);
    if (!config) continue;
    if (Object.prototype.hasOwnProperty.call(config, "workflowRef")) return true;
    if (depth < MAX_REFERENCE_DEPTH) {
      const embedded = objectRow(config.graph);
      if (embedded && declaresFixedReference(embedded, depth + 1)) return true;
    }
  }
  return false;
}

function assertRootProof(definition: Row, run: Row, snapshot: RunReferenceSnapshotProjection) {
  if (!snapshot.available) throw snapshot.reason === "missing" ? missingSnapshot() : invalidSnapshot("此运行的固定版本子流程冻结快照无效。请重新运行后再提交。");
  const runWorkflowId = String(run.workflow_id);
  const runRevision = Number(run.revision);
  if (snapshot.root.workflowId !== runWorkflowId || snapshot.root.revision !== runRevision) {
    throw invalidSnapshot("此运行的固定版本子流程冻结快照与运行版本不一致。请重新运行后再提交。");
  }
  if (typeof run.environment_ref === "string" && run.environment_ref && run.environment_ref !== snapshot.rootEnvironmentRef) {
    throw invalidSnapshot("此运行的固定版本子流程冻结快照与运行环境不一致。请重新运行后再提交。");
  }
  if (definition.workflowId !== undefined && definition.workflowId !== runWorkflowId) {
    throw invalidSnapshot("此运行使用的工作流版本与冻结快照不一致。请重新运行后再提交。");
  }
  if (definition.revision !== undefined && Number(definition.revision) !== runRevision) {
    throw invalidSnapshot("此运行使用的工作流版本与冻结快照不一致。请重新运行后再提交。");
  }
}

/**
 * Reads only the exact target revisions frozen at launch. It never resolves a
 * target's current head, and every reachable reference must be present.
 */
async function frozenReferences(definition: Row, run: Row, snapshot: RunReferenceSnapshotProjection): Promise<AssignmentWorkflowReference[] | undefined> {
  const requiresReferences = declaresFixedReference(definition);
  if (!snapshot.available) {
    if (requiresReferences) throw snapshot.reason === "missing" ? missingSnapshot() : invalidSnapshot("此运行的固定版本子流程冻结快照无效。请重新运行后再提交。");
    return undefined;
  }
  assertRootProof(definition, run, snapshot);
  if (!requiresReferences) throw invalidSnapshot("此运行没有固定版本子流程，但冻结快照包含引用数据。请重新运行后再提交。");

  return freezeTargets(definition,snapshot.root,snapshot.targets);
}

export async function freezeBrowserReferences(artifact:BrowserSubmissionArtifact) {
  const targets=artifact.references??[];
  if(!targets.length) {
    if(declaresFixedReference(artifact.definition))throw missingSnapshot();
    return undefined;
  }
  if(targets.length>MAX_REFERENCE_TARGETS || targets.some(target=>
    target.environmentRef!=="browser" || target.definition.schemaVersion!=="2.0" ||
    target.workflowId!==target.definition.workflowId || target.revision!==target.definition.revision ||
    target.name!==target.definition.name))throw invalidSnapshot("引用的子流程与冻结定义不一致。");
  const result=await freezeTargets(artifact.definition,artifact,targets);
  // Preserve launch order for idempotent retries and reject unused definitions.
  if(result.length!==targets.length || result.some((row,i)=>row.workflowId!==targets[i].workflowId ||
    row.revision!==targets[i].revision))throw invalidSnapshot("引用的子流程与本次运行不一致。");
  return result;
}

async function freezeTargets(definition:Row,root:{workflowId:string;revision:number},entries:RunReferenceTargetProjection[]) {
  const issues = workflowReferenceIssues(definition);
  if (issues.length) throw invalidSnapshot("此运行的固定版本子流程定义无效，无法保存冻结快照。请重新运行后再提交。");

  const targets = new Map<string, RunReferenceTargetProjection>();
  for (const target of entries) targets.set(referenceKey(target.workflowId, target.revision, target.environmentRef), target);

  const ordered: RunReferenceTargetProjection[] = [];
  const seen = new Set<string>();
  const walked = new Set<string>();
  const rootIdentity = `${root.workflowId}@${root.revision}`;
  const walk = (current: Row, path: string[], depth: number) => {
    const currentIssues = workflowReferenceIssues(current);
    if (currentIssues.length) throw invalidSnapshot("此运行的固定版本子流程定义无效，无法保存冻结快照。请重新运行后再提交。");
    const edges = workflowReferenceEdges(current);
    if (depth >= MAX_REFERENCE_DEPTH && edges.length) throw invalidSnapshot("此运行的固定版本子流程引用层级超出限制。请重新运行后再提交。");
    for (const edge of edges) {
      const identity = `${edge.targetWorkflowId}@${edge.targetRevision}`;
      if (path.includes(identity)) throw invalidSnapshot("此运行的固定版本子流程引用形成了循环。请重新运行后再提交。");
      const key = referenceKey(edge.targetWorkflowId, edge.targetRevision, edge.environmentRef);
      const target = targets.get(key);
      if (!target) throw invalidSnapshot(`冻结快照缺少固定版本子流程 ${identity}。请重新运行后再提交。`);
      if (!seen.has(key)) {
        seen.add(key);
        ordered.push(target);
        if (ordered.length > MAX_REFERENCE_TARGETS) throw invalidSnapshot("此运行的固定版本子流程数量超出限制。请重新运行后再提交。");
      }
      if (!walked.has(key)) {
        walked.add(key);
        walk(target.definition, [...path, identity], depth + 1);
      }
    }
  };
  walk(definition, [rootIdentity], 0);
  if (!ordered.length) throw invalidSnapshot("此运行的固定版本子流程冻结快照不完整。请重新运行后再提交。");

  return Promise.all(ordered.map(async (target) => ({
    workflowId: target.workflowId,
    revision: target.revision,
    name: target.name,
    environmentRef: target.environmentRef,
    definitionHash: await workflowDigest(target.definition),
    definition: workflowProjection(target.definition) as Row,
  })));
}

/** Read private runtime tables with the service client after authenticating the owner and assignment. */
export async function freezeAssignmentWorkflow(client: SupabaseClient, owner: string, courseId: string, assignmentId: string, workflowTemplateId: string, runId: string): Promise<AssignmentWorkflowSnapshot> {
  workflowUuid(runId);
  const result = await client.from("workflow_live_runs")
    .select("workflow_id,revision,definition_hash,environment_ref,launch_context,output,registry_snapshot")
    .eq("owner_user_id", owner).eq("run_id", runId).eq("workflow_id", workflowTemplateId)
    .eq("mode", "live").eq("status", "success").maybeSingle();
  const run = dataOrThrow(result.data as Row | null, result.error, "Assignment Workflow execution");
  const launch = run?.launch_context as Row | null | undefined;
  if (!run || launch?.courseId !== courseId || launch.assignmentId !== assignmentId || launch.workflowTemplateId !== workflowTemplateId) {
    throw new ApiError(404, "assignment_workflow_run_unavailable", "请选择从本作业发起并已完成的工作流运行。");
  }
  const revision = await client.from("workflow_revisions").select("definition")
    .eq("owner_user_id", owner).eq("workflow_id", workflowTemplateId)
    .eq("revision", run.revision).eq("definition_hash", run.definition_hash).maybeSingle();
  const saved = dataOrThrow(revision.data as Row | null, revision.error, "Assignment Workflow revision");
  if (!saved) throw new ApiError(409, "assignment_workflow_revision_unavailable", "运行使用的工作流版本无法读取，请重新运行后提交。");
  const rawDefinition = objectRow(saved.definition);
  if (!rawDefinition) throw new ApiError(409, "assignment_workflow_revision_unavailable", "运行使用的工作流版本无法读取，请重新运行后提交。");
  const references = await frozenReferences(rawDefinition, run, workflowRunReferencesDto(run.registry_snapshot));
  const definition = workflowProjection(rawDefinition) as Row;
  const output = workflowProjection(run.output);
  const runEditor = objectRow(objectRow(run.registry_snapshot)?.editorSnapshot);
  const resultPresentation = parseResultPresentation(workflowProjection(runEditor?.resultPresentation));
  return {
    workflowId: workflowTemplateId, revision: Number(run.revision), definitionHash: String(run.definition_hash),
    name: String(definition.name ?? "工作流"), definition, ...(references ? { references } : {}), ...(output == null ? {} : { output }), ...(resultPresentation ? { resultPresentation } : {}),
  };
}

async function projectReference(value: unknown): Promise<AssignmentWorkflowReference | undefined> {
  const reference = objectRow(value);
  if (!reference) return undefined;
  const workflowId = typeof reference.workflowId === "string" ? reference.workflowId.trim() : "";
  const revision = typeof reference.revision === "number" && Number.isSafeInteger(reference.revision) && reference.revision > 0 ? reference.revision : undefined;
  const environmentRef = typeof reference.environmentRef === "string" ? reference.environmentRef.trim() : "";
  const definition = objectRow(reference.definition);
  if (!workflowId || workflowId.length > 128 || revision === undefined || !environmentRef || environmentRef.length > 160 || !definition) return undefined;
  const name = typeof reference.name === "string" && reference.name.trim() ? reference.name : (typeof definition.name === "string" && definition.name.trim() ? definition.name : workflowId);
  let definitionHash = typeof reference.definitionHash === "string" ? reference.definitionHash : "";
  if (!definitionHash) {
    try { definitionHash = await workflowDigest(definition); } catch { return undefined; }
  }
  const projected = workflowProjection(definition) as Row;
  return { workflowId, revision, name, environmentRef, definitionHash, definition: projected };
}

/** Re-projects only the whitelisted child identity and frozen Definition fields. */
export async function projectAssignmentWorkflowReferences(value: unknown): Promise<AssignmentWorkflowReference[] | undefined> {
  if (!Array.isArray(value)) return undefined;
  const references: AssignmentWorkflowReference[] = [];
  const seen = new Set<string>();
  for (const candidate of value) {
    const reference = await projectReference(candidate);
    if (!reference) continue;
    const key = referenceKey(reference.workflowId, reference.revision, reference.environmentRef);
    if (seen.has(key)) continue;
    seen.add(key);
    references.push(reference);
    if (references.length >= MAX_REFERENCE_TARGETS) break;
  }
  return references.length ? references : undefined;
}
