import canonicalize from "canonicalize";
import { syncedDraftDocument, type BrowserCloudDraft } from "../domain/v2/browserDraftDependencies";
import type { WorkflowDocumentV2 } from "../domain/v2/types";

export type SyncPreference = { enabled: boolean; version: number; paused?: boolean };
export type LocalDocument = {
  document: WorkflowDocumentV2;
  updatedAt: string;
  createdAt: string;
  previous?: WorkflowDocumentV2[];
  // Server CAS versions are independent of both local revision counters.
  cloud?: { modifiedAt?: string; syncedAt?: string; version: number; revision?: number; editorRevision?: number };
  backup?: WorkflowDocumentV2;
};
export type SyncConflict = {
  account: string;
  local: WorkflowDocumentV2;
  remote: BrowserCloudDraft;
  version: number;
};
export type SyncResult = { count: number; updated: number; conflicts: SyncConflict[] };
export type SyncMode = "auto" | "import" | "inspect";

export function draftMetadata(entry: LocalDocument) {
  const { cloud, document } = entry;
  const clean = cloud && cloud.revision === document.definition.revision &&
    cloud.editorRevision === document.editor.editorRevision;
  return {
    updatedAt: clean && cloud.modifiedAt ? cloud.modifiedAt : entry.updatedAt,
    syncedAt: cloud?.syncedAt,
    storage: !cloud ? "local" as const : clean ? "synced" as const : "modified" as const
  };
}

export function baseline(version: number, doc: WorkflowDocumentV2) {
  return { version, revision: doc.definition.revision, editorRevision: doc.editor.editorRevision };
}

export function sameHead(a: WorkflowDocumentV2, b: WorkflowDocumentV2) {
  return canonicalize(syncedDraftDocument(a)) === canonicalize(syncedDraftDocument(b));
}

export function syncAction(local: LocalDocument | undefined, remote: BrowserCloudDraft, preference: SyncPreference | undefined, mode: SyncMode) {
  if (remote.document.archived || local?.document.archived || (mode === "auto" && preference?.paused)) return "skip";
  if (!local) return mode === "inspect" ? "skip" : "replace";
  const base = local.cloud;
  const version = base?.version ?? preference?.version ?? 0;
  if (remote.version < version || (mode === "auto" && remote.version === base?.version)) return "skip";
  if (sameHead(local.document, remote.document)) return "match";
  if (base?.version === remote.version && base.revision === local.document.definition.revision
    && base.editorRevision === local.document.editor.editorRevision) return "skip";
  if (mode === "inspect") return "ask";
  // The old manual read could advance the preference even though it skipped the document.
  // An equal preference alone is therefore not a reliable baseline for an older canvas.
  if (remote.version === version && (base || remote.document.definition.revision <= local.document.definition.revision)) return "skip";
  // Old imports set both timestamps in one transaction. A saved layout also changes updatedAt.
  const clean = base
    ? base.revision === local.document.definition.revision && base.editorRevision === local.document.editor.editorRevision
    : version > 0 && !!local.createdAt && local.createdAt === local.updatedAt && !local.previous?.length;
  return clean ? "replace" : "ask";
}

export function replaceHead(local: LocalDocument | undefined, next: WorkflowDocumentV2, now: string): LocalDocument {
  if (!local) return { document: next, createdAt: now, updatedAt: now };
  const before = local.document;
  if (canonicalize(before.definition) === canonicalize(next.definition)) {
    const editorRevision = Math.max(before.editor.editorRevision + 1, next.editor.editorRevision);
    return { ...local, document: { ...next, editor: { ...next.editor, editorRevision } }, updatedAt: now, backup: before };
  }
  const previous = [...local.previous ?? [], before];
  // Never assign different contents to a pinned revision or reuse a stale editor's save token.
  const highest = previous.reduce((max, item) => Math.max(max, item.definition.revision), 0);
  const revision = Math.max(highest + 1, next.definition.revision);
  const editorRevision = Math.max(before.editor.editorRevision + 1, next.editor.editorRevision);
  const document = { ...next, definition: { ...next.definition, revision },
    editor: { ...next.editor, definitionRevision: revision, editorRevision } };
  return { ...local, document, updatedAt: now, previous, backup: before };
}
