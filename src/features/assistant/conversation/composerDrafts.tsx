import { createContext, useContext, useState, useSyncExternalStore, type ReactNode, type SetStateAction } from "react";
import type { ComposerAttachment } from "@/shared/ui/HomeComposer";

type Draft = { text: string; links: string[]; attachments: ComposerAttachment[]; error: string };
const empty: Draft = { text: "", links: [], attachments: [], error: "" };

// Uploads and failed sends can finish after the originating page unmounts.
// Keep the subscription local to the editor, never re-render the whole app on typing.
function editor() {
  let value = empty;
  const listeners = new Set<() => void>();
  function update(change: (draft: Draft) => Draft) {
    value = change(value);
    for (const notify of listeners) notify();
  }
  return {
    read: () => value,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    update,
    setText(text: SetStateAction<string>) {
      update(current => ({ ...current, text: typeof text === "function" ? text(current.text) : text }));
    }
  };
}

// The authenticated boundary owns this in-memory cache. Never serialize message
// contents, attachment data or unsent links into history or browser storage.
function createDrafts() {
  const drafts = new Map<string, ReturnType<typeof editor>>();
  const key = (scope: string, sessionId: string | null) => JSON.stringify([scope, sessionId]);
  return {
    get(scope: string, sessionId: string | null) {
      const id = key(scope, sessionId);
      if (!drafts.has(id)) drafts.set(id, editor());
      return drafts.get(id)!;
    },
    created(scope: string, sessionId: string) {
      const pending = drafts.get(key(scope, null));
      if (!pending || drafts.has(key(scope, sessionId))) return;
      drafts.delete(key(scope, null));
      drafts.set(key(scope, sessionId), pending);
    },
    remove(scope: string, sessionId: string) {
      drafts.delete(key(scope, sessionId));
    },
  };
}

const Drafts = createContext<ReturnType<typeof createDrafts> | null>(null);
export function AssistantDraftBoundary({ children }: { children: ReactNode }) {
  const [cache] = useState(createDrafts);
  return <Drafts.Provider value={cache}>{children}</Drafts.Provider>;
}
export const useAssistantDrafts = () => useContext(Drafts);
export function useComposerDraft(scope: string, sessionId: string | null) {
  const [local] = useState(createDrafts);
  const entry = (useAssistantDrafts() ?? local).get(scope, sessionId);
  const draft = useSyncExternalStore(entry.subscribe, entry.read, entry.read);
  return { ...entry, draft };
}
