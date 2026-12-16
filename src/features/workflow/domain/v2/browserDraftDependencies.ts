import { portableFiles } from "./files.js";
import { publicHttpTool, type PublicHttpConnection } from "./publicHttpConnections.js";
import { publicMcpConnectionSchema, publicMcpTools, type PublicMcpConnection } from "./publicMcpConnections.js";
import { syncedBrowserConnectionSchema, syncedBrowserTools, type SyncedBrowserConnection } from "./syncedBrowserConnections.js";
import { workflowResourceReferences } from "./resourceReferences.js";
import type { WorkflowDefinitionV2, WorkflowDocumentV2 } from "./types.js";
import { fixedReferenceIssue, workflowReferenceUsages } from "./workflowReferences.js";

type LegacyBrowserDraftDependencies = {
  version: 1;
  workflows: WorkflowDocumentV2[];
  publicConnections: PublicHttpConnection[];
  publicMcpConnections?: PublicMcpConnection[];
};
export type BrowserDraftDependencies = LegacyBrowserDraftDependencies | {
  version: 2;
  workflows: WorkflowDocumentV2[];
  connections: SyncedBrowserConnection[];
};
export type BrowserSyncedDocument = WorkflowDocumentV2 & { dependencies?: BrowserDraftDependencies };
export type BrowserCloudDraft = { updated_at?: string; workflow_id: string; version: number; document: BrowserSyncedDocument };
export const browserDraftEndpoint = "/api/workflows?resource=browser-drafts";

export function draftIdentity(workflowId: string, revision: number) {
  return `${workflowId}@${revision}`;
}

export function workflowDocumentIdentity(document: WorkflowDocumentV2) {
  return draftIdentity(document.definition.workflowId, document.definition.revision);
}

export function fixedDrafts(root: WorkflowDocumentV2, resolve: (id: string, revision: number) => WorkflowDocumentV2 | undefined) {
  const issue = fixedReferenceIssue(root.definition, (id, revision) =>
    draftIdentity(id, revision) === workflowDocumentIdentity(root) ? root.definition : resolve(id, revision)?.definition);
  if (issue) throw new Error(issue.message);

  const result = new Map<string, WorkflowDocumentV2>();
  function walk(definition: WorkflowDefinitionV2) {
    for (const ref of workflowReferenceUsages(definition)) {
      const key = draftIdentity(ref.workflowId, ref.revision);
      if (result.has(key)) continue;
      const target = resolve(ref.workflowId, ref.revision);
      if (!target || target.archived || ref.environmentRef !== "browser" || workflowDocumentIdentity(target) !== key) {
        throw new Error(`「${ref.nodeLabel}」所引用的固定子流程版本 ${ref.revision} 不可用，请先恢复该版本。`);
      }
      result.set(key, target);
      walk(target.definition);
    }
  }
  walk(root.definition);
  return result;
}

export function publicConnectionUsages(documents: readonly WorkflowDocumentV2[]) {
  return documents.flatMap(({ definition }) => workflowResourceReferences(definition)
    .filter(resource => resource.kind === "api" && resource.ref.startsWith("browser:")));
}

export async function validateDraftDependencies(document: BrowserSyncedDocument) {
  const bundle = document.dependencies;
  if (!bundle) return;
  const documents = new Map(bundle.workflows.map(item => [workflowDocumentIdentity(item), item]));
  const resolved = fixedDrafts(document, (id, revision) => documents.get(draftIdentity(id, revision)));
  if (documents.size !== bundle.workflows.length || documents.size !== resolved.size) {
    throw new Error("固定子流程有重复项或包含当前工作流未引用的版本。");
  }
  const resources = publicConnectionUsages([document, ...resolved.values()]);
  const tools = bundle.version === 2 ? (await Promise.all(bundle.connections.map(connection =>
    syncedBrowserTools(syncedBrowserConnectionSchema.parse(connection))))).flat() : (await Promise.all([
    Promise.all(bundle.publicConnections.map(publicHttpTool)),
    ...((bundle.publicMcpConnections ?? []).map(connection => publicMcpTools(publicMcpConnectionSchema.parse(connection)))),
  ])).flat();
  if (bundle.version === 2 && new Set(bundle.connections.map(connection => draftIdentity(connection.id, connection.version))).size !== bundle.connections.length) {
    throw new Error("工作流包含重复的同步连接版本。");
  }
  const seen = new Set<string>();
  for (const tool of tools) {
    const linked = resources.filter(resource => resource.ref === tool.ref);
    if (!linked.length || seen.has(tool.ref)) throw new Error("公开连接包含重复工具或未被工作流引用。");
    seen.add(tool.ref);
    const mismatch = linked.flatMap(resource => resource.usages)
      .find(usage => usage.field === "toolRef" && usage.contractDigest !== tool.contractDigest);
    if (mismatch) throw new Error(`「${mismatch.label}」的公开连接地址或参数已变更，请核对连接版本。`);
  }
  if (bundle.version === 2 && resources.some(resource => !seen.has(resource.ref))) {
    throw new Error("有工作流引用的连接未能随此版本同步。");
  }
}

export function syncedDraftDocument({ definition, editor }: WorkflowDocumentV2): WorkflowDocumentV2 {
  return portableFiles({ definition, editor });
}
