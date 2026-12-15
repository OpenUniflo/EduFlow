import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import {
  missingPracticeCases,
  type PracticeDelivery,
  type PracticeDraft,
  type PracticeRun,
  type PracticeTask,
} from "./model";

/** The one draft key used by current browsers. */
export function practiceDraftCategory(deliveryId: string) {
  return "classwork:" + deliveryId;
}

/**
 * Drafts written before the storage-key migration were scoped to one release
 * and one attempt. They stored `{requestId,runs}` and no release field.
 */
export function legacyPracticeDraftCategory(
  deliveryId: string,
  releaseId: string,
  latestId?: string | null,
) {
  return (
    practiceDraftCategory(deliveryId) +
    ":" +
    releaseId +
    ":" +
    (latestId || "first")
  );
}

export type PracticeDraftStorage = {
  read<T>(owner: string, category: string): Promise<T | undefined>;
  update<T>(
    owner: string,
    category: string,
    change: (current: T | undefined) => T,
  ): Promise<T>;
};

const defaultPracticeDraftStorage: PracticeDraftStorage = {
  read: readAccountData,
  update: updateAccountData,
};

/**
 * The request identity is not UI state, but a migrated pre-submit draft still
 * owns one. Keep it as optional storage metadata and use it only for that
 * in-flight submission; acknowledged submissions never reuse it.
 */
export type StoredPracticeDraft = PracticeDraft & { requestId?: string };

/** Account storage is untrusted browser data; only a matching release is reusable. */
export function readPracticeDraft(value: unknown, releaseId: string): StoredPracticeDraft | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<StoredPracticeDraft>;
  if (candidate.releaseId !== releaseId) return null;
  if (!Array.isArray(candidate.runs)) return null;
  const storedRuns = candidate.runs.filter(isPracticeRun);
  const workflowId =
    typeof candidate.workflowId === "string" && candidate.workflowId
      ? candidate.workflowId
      : storedRuns[0]?.document.definition.workflowId;
  return {
    releaseId,
    requestId:
      typeof candidate.requestId === "string" && candidate.requestId
        ? candidate.requestId
        : undefined,
    workflowId,
    runs: workflowId
      ? storedRuns.filter(
          (run) => run.document.definition.workflowId === workflowId,
        )
      : storedRuns,
  };
}

export function beginPracticeDraft(
  releaseId: string,
  workflowId?: string,
): StoredPracticeDraft {
  return { releaseId, workflowId, runs: [] };
}

/**
 * Read the legacy `{requestId,runs}` shape without dropping runs. The old key
 * already identifies the release and attempt, so the release is restored here.
 */
export function readLegacyPracticeDraft(
  value: unknown,
  releaseId: string,
): StoredPracticeDraft | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<StoredPracticeDraft>;
  if (typeof candidate.requestId !== "string" || !candidate.requestId) return null;
  if (!Array.isArray(candidate.runs)) return null;
  const runs = candidate.runs.filter(isPracticeRun);
  const workflowId =
    typeof candidate.workflowId === "string" && candidate.workflowId
      ? candidate.workflowId
      : runs[0]?.document.definition.workflowId;
  return {
    releaseId,
    requestId: candidate.requestId,
    workflowId,
    runs,
  };
}

export type PracticeDraftDelivery = Pick<
  PracticeDelivery,
  "id" | "releaseId" | "latest"
>;

/**
 * Load the current key, or migrate the one legacy draft for this release and
 * attempt. Migration goes through a read-write transaction and keeps a draft
 * another tab committed for the same release instead of overwriting it.
 */
export async function readOrMigratePracticeDraft(
  owner: string,
  delivery: PracticeDraftDelivery,
  storage: PracticeDraftStorage = defaultPracticeDraftStorage,
): Promise<StoredPracticeDraft> {
  const category = practiceDraftCategory(delivery.id);
  const current = await storage.read<unknown>(owner, category);
  const currentDraft = readPracticeDraft(current, delivery.releaseId);
  if (currentDraft) return currentDraft;

  const legacy = readLegacyPracticeDraft(
    await storage.read<unknown>(
      owner,
      legacyPracticeDraftCategory(
        delivery.id,
        delivery.releaseId,
        delivery.latest?.id,
      ),
    ),
    delivery.releaseId,
  );
  if (!legacy) return beginPracticeDraft(delivery.releaseId);

  return storage.update<StoredPracticeDraft>(owner, category, (latest) => {
    const latestDraft = readPracticeDraft(latest, delivery.releaseId);
    return latestDraft ?? legacy;
  });
}

/**
 * The work to reopen after a reload, a returned submission or a withdrawal.
 * The newest submission wins so a withdrawn attempt can be edited and retried;
 * the latest counting work is only the fallback for older payloads.
 */
export function resumeWorkflowId(
  delivery: Pick<PracticeDelivery, "latest" | "history">,
): string | undefined {
  const recent = delivery.history?.find(item => item.source || item.workflowId);
  return (
    recent?.source ?? recent?.workflowId ??
    delivery.latest?.work?.workflowId ??
    undefined
  );
}

/**
 * Switching the draft's work keeps the case input rules, but drops runs frozen
 * from other works so they cannot silently count for the new work.
 */
export function switchPracticeWorkflow(
  draft: PracticeDraft,
  workflowId: string,
): PracticeDraft {
  return {
    ...draft,
    workflowId,
    runs: draft.runs.filter(
      (run) => run.document.definition.workflowId === workflowId,
    ),
  };
}

export function removePracticeRun(draft: PracticeDraft, runId: string): PracticeDraft {
  return { ...draft, runs: draft.runs.filter((run) => run.runId !== runId) };
}

export function practiceDraftReady(task: PracticeTask, draft?: PracticeDraft | null) {
  if (!draft?.workflowId) return false;
  if (draft.runs.length < task.minimumRuns) return false;
  if (missingPracticeCases(task, draft.runs).length) return false;
  return draft.runs.every(
    (run) => run.document.definition.workflowId === draft.workflowId,
  );
}

function isPracticeRun(value: unknown): value is PracticeRun {
  if (!value || typeof value !== "object") return false;
  const run = value as Partial<PracticeRun>;
  return (
    typeof run.runId === "string" &&
    typeof run.caseId === "string" &&
    typeof run.document?.definition?.workflowId === "string" &&
    Array.isArray(run.steps) &&
    Array.isArray(run.references)
  );
}
