// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { AssistantDraftBoundary } from "@/features/assistant/conversation/composerDrafts";
import { useHomeComposer } from "./useHomeComposer";

vi.mock("@/features/evidence/evidenceClient", () => ({ uploadEvidence: (file: File) => Promise.resolve(file.name) }));
vi.mock("@/shared/browser/release", () => ({ browserAI: false }));

describe("Home draft lifetime", () => {
  it("reserves uploading slots and returns a rejected draft only to its original conversation and account", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const root = createRoot(document.createElement("div"));
    const send = vi.fn(async () => false);
    let editor!: ReturnType<typeof useHomeComposer>;
    function Compose({ id }: { id: string }) {
      editor = useHomeComposer(id, send);
      return null;
    }
    function show(id?: string, account = "one") {
      act(() => root.render(<AssistantDraftBoundary key={account}>{id && <Compose id={id} />}</AssistantDraftBoundary>));
    }
    try {
      show("first");
      const files = Array.from({ length: 5 }, (_, i) => new File(["test"], i + ".txt"));
      await act(async () => {
        editor.onChange("first\nsecond");
        editor.onLinksChange(["https://example.invalid"]);
        await Promise.all([editor.onAddFiles(files.slice(0, 2)), editor.onAddFiles(files.slice(2))]);
      });
      expect(editor.attachments.map(a => a.name)).toEqual(["0.txt", "1.txt", "2.txt", "3.txt"]);
      expect(editor.attachmentError).toMatch(/4 份.*已加入 2 份.*4\.txt/);
      await act(async () => editor.onSubmit(editor.value, { mentions: [], links: editor.links }));
      show();
      show("second");
      expect(editor).toMatchObject({ value: "", links: [], attachments: [] });
      show("first");
      expect(editor).toMatchObject({ value: "first\nsecond", links: ["https://example.invalid"] });
      expect(editor.attachments).toHaveLength(4);
      expect(send).toHaveBeenCalledTimes(1);
      act(() => editor.onRemoveAttachment("0.txt"));
      await act(async () => editor.onAddFiles(files.slice(-1)));
      expect(editor.attachments.map(a => a.name)).toEqual(["1.txt", "2.txt", "3.txt", "4.txt"]);
      send.mockResolvedValue(true);
      await act(async () => {
        const pending = editor.onSubmit(editor.value, { mentions: [], links: editor.links });
        editor.onChange("later edit");
        await pending;
      });
      expect(editor).toMatchObject({ value: "later edit", links: [], attachments: [] });
      show("first", "two");
      expect(editor.value).toBe("");
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});
