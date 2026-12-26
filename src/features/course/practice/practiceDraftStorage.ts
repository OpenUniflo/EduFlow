import type { PracticeDraft } from "./practiceModel";

export type PracticeAddress = {
  account: string;
  course: string;
  task: string;
  revision?: string;
  action?: string;
  versioned: boolean;
};

export function practiceDraftAddress(scope: PracticeAddress) {
  const { account, course, task, revision, action, versioned } = scope;
  const legacy = `eduflow.practice-draft:${account}:${course}:${task}`;
  if (!versioned && !action) return { key: legacy };
  const prefix =
    JSON.stringify([
      "practice-draft-v2",
      account,
      course,
      task,
      action ?? null,
    ]).slice(0, -1) + ",";
  return {
    key: prefix + JSON.stringify(revision ?? null) + "]",
    prefix,
    legacy:
      !action && ![account, course, task].some((value) => value.includes(":"))
        ? legacy
        : undefined,
  };
}

export function parsePracticeDraft(value: unknown): PracticeDraft | undefined {
  if (!value || typeof value !== "object") return;
  const { note, link, linkedWorkName, linkedWorkVersion } =
    value as Partial<PracticeDraft>;
  if (typeof note !== "string" || typeof link !== "string") return;
  return {
    note,
    link,
    attachmentIds: [],
    attachmentNames: [],
    ...(typeof linkedWorkName === "string" &&
    typeof linkedWorkVersion === "string"
      ? { linkedWorkName, linkedWorkVersion }
      : {}),
  };
}

// Never associate old files, outputs, runs, submission IDs or reviews with a
// different revision. Reading this list is only for the learner's own editor.
export function earlierPracticeDrafts(
  storage: Storage,
  prefix: string,
  current: string,
  legacy?: string,
) {
  const drafts: { revision?: string; note: string; link: string }[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || key === current || (key !== legacy && !key.startsWith(prefix)))
      continue;
    try {
      const revision = key === legacy ? undefined : JSON.parse(key)[5];
      const draft = parsePracticeDraft(
        JSON.parse(storage.getItem(key) ?? "null"),
      );
      if (draft && (draft.note || draft.link))
        drafts.push({
          revision: typeof revision === "string" ? revision : undefined,
          note: draft.note,
          link: draft.link,
        });
    } catch {
      /* Leave unreadable versions untouched. */
    }
  }
  return drafts;
}

export function assistantDraftText(value: unknown, visible: boolean) {
  if (!visible) return;
  const draft = parsePracticeDraft(value);
  if (!draft) return;
  const note = draft.note.slice(0, 8000),
    link = draft.link.slice(0, 2000);
  if (note || link)
    return { ...(note ? { note } : {}), ...(link ? { link } : {}) };
}
