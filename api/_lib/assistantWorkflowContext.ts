import type { SupabaseClient } from "@supabase/supabase-js";
import { nodeCardSummary } from "../../src/features/workflow/domain/v2/nodeSummary.js";
import { presentExecutionError } from "../../src/features/workflow/editor/v2/errorPresentation.js";
import type { AssistantContextSnapshot } from "../../src/features/assistant/assistantContract.js";
import { graphAtRevision, type RunReferenceSnapshot } from "../../src/features/workflow/domain/v2/runReferences.js";
import { workflowRunReferencesDto } from "./workflowV2RunReferences.js";
import type { WorkflowNodeV2 } from "../../src/features/workflow/domain/v2/types.js";

type Row = Record<string, unknown>;

export type AssistantWorkflowNode = { id: string; type: string; title: string; summary: string };
type AssistantRun = {
  runId: string;
  status: string;
  revision?: number;
  createdAt?: string;
  finishedAt?: string;
  error?: { title: string; message: string };
};
export type AssistantWorkflowContext = {
  workflowId: string;
  name: string;
  revision: number;
  archived: boolean;
  nodeCount: number;
  nodes: AssistantWorkflowNode[];
  truncated: boolean;
  selectedNode?: AssistantWorkflowNode;
  latestRun?: AssistantRun;
  selectedRun?: AssistantRun;
  root?: {workflowId: string; revision: number};
  graphPath?: string[];
};

function objectValue(value: unknown): Row | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : undefined;
}

function safeString(value: unknown, max = 240): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

/** Read-only projection for the Assistant; never includes config values that can hold credentials. */
export function buildAssistantWorkflowContext(definition: unknown, latestRun: unknown, selectedNodeId?: string): AssistantWorkflowContext | null {
  const source = objectValue(definition);
  if (!source) return null;
  const workflowId = safeString(source.workflowId, 160);
  if (!workflowId) return null;
  const nodes = (Array.isArray(source.nodes) ? source.nodes : []).flatMap((value): AssistantWorkflowNode[] => {
    const node = objectValue(value);
    if (!node) return [];
    const id = safeString(node.id, 160);
    const type = safeString(node.type, 80);
    const title = safeString(node.label, 160) ?? id;
    if (!id || !type || !title) return [];
    let summary = type;
    try {
      summary = nodeCardSummary({
        id,
        label: title,
        type,
        typeVersion: typeof node.typeVersion === "number" ? node.typeVersion : 1,
        config: objectValue(node.config) ?? {},
        inputs: objectValue(node.inputs) ?? {},
        writes: objectValue(node.writes) ?? {}
      } as WorkflowNodeV2).text;
    } catch { /* a malformed node still contributes only its safe identity */ }
    return [{ id, type, title, summary }];
  });
  const selectedNode = selectedNodeId ? nodes.find((node) => node.id === selectedNodeId) : undefined;
  const run = objectValue(latestRun);
  const runError = objectValue(run?.error);
  const presented = runError ? presentExecutionError({ ...runError, scope: "run" } as never) : undefined;
  return {
    workflowId,
    name: safeString(source.name, 160) ?? workflowId,
    revision: typeof source.revision === "number" && Number.isFinite(source.revision) ? source.revision : 0,
    archived: source.archived === true,
    nodeCount: nodes.length,
    nodes: nodes.slice(0, 100),
    truncated: nodes.length > 100,
    ...(selectedNode ? { selectedNode } : {}),
    ...(run ? {
      latestRun: {
        runId: String(run.run_id ?? ""),
        status: String(run.status ?? "unknown"),
        ...(typeof run.revision === "number" ? { revision: run.revision } : {}),
        ...(safeString(run.created_at) ? { createdAt: safeString(run.created_at) } : {}),
        ...(safeString(run.finished_at) ? { finishedAt: safeString(run.finished_at) } : {}),
        ...(presented ? { error: { title: presented.title, message: presented.message } } : {})
      }
    } : {})
  };
}

/** Browser identities only locate the owner's immutable records. A selected
 * Run or pinned graph never falls back to the current draft or latest Run. */
export async function readAssistantWorkflowContext(client: SupabaseClient, ownerId: string, workflowId: string,
  selectedNodeId?: string, view?: Pick<AssistantContextSnapshot, "workflowRevision" | "workflowGraphPath" | "runId">): Promise<AssistantWorkflowContext | null> {
  const exact = view?.workflowRevision !== undefined;
  const head = await client.from("workflow_v2_definitions").select(exact ? "archived" : "current_revision,archived")
    .eq("owner_user_id", ownerId).eq("workflow_id", workflowId).maybeSingle();
  const headRow = head.data as Row | null;
  if (head.error || !headRow) return null;
  const revision = view?.workflowRevision ?? Number(headRow.current_revision);
  if (!Number.isSafeInteger(revision) || revision < 1) return null;
  const revisionResult = await client.from("workflow_revisions").select("definition").eq("owner_user_id", ownerId)
    .eq("workflow_id", workflowId).eq("revision", revision).maybeSingle();
  const revisionRow = revisionResult.data as Row | null;
  if (revisionResult.error || !revisionRow) return null;
  const fields = "run_id,status,revision,created_at,finished_at,error";
  if (exact) {
    const graphPath = view.workflowGraphPath ?? [];
    let run: Row | null = null;
    let references: RunReferenceSnapshot | undefined;
    if (view.runId) {
      const result = await client.from("workflow_live_runs")
        .select("run_id,status,revision,created_at,finished_at,error,environment_ref,refs:registry_snapshot->workflowReferences")
        .eq("owner_user_id", ownerId).eq("workflow_id", workflowId).eq("revision", revision).eq("run_id", view.runId).maybeSingle();
      run = result.data as Row | null;
      if (result.error || !run || run.run_id !== view.runId || run.revision !== revision) return null;
      if (graphPath.length) {
        const snapshot = workflowRunReferencesDto({workflowReferences: run.refs});
        if (snapshot.available && snapshot.rootEnvironmentRef !== run.environment_ref) return null;
        references = snapshot as RunReferenceSnapshot;
      }
    }
    const graph = graphAtRevision(revisionRow.definition, workflowId, revision, graphPath, references);
    if (!graph) return null;
    const projected = buildAssistantWorkflowContext({ ...graph, archived: headRow.archived === true }, run, selectedNodeId);
    if (!projected || (selectedNodeId && !projected.selectedNode)) return null;
    const { latestRun, ...target } = projected;
    return { ...target, root: { workflowId, revision }, graphPath, ...(latestRun ? {selectedRun: latestRun} : {}) };
  }
  const runResult = await client.from("workflow_live_runs").select(fields).eq("owner_user_id", ownerId)
    .eq("workflow_id", workflowId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return buildAssistantWorkflowContext(
    { ...(objectValue(revisionRow.definition) ?? {}), archived: headRow.archived === true, revision },
    runResult.error ? null : runResult.data,
    selectedNodeId
  );
}
