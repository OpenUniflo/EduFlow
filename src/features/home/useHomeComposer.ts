import { useComposerDraft } from "@/features/assistant/conversation/composerDrafts";
import { ASSISTANT_HOME_SOURCE } from "@/features/assistant/assistantSessionScope";
import { uploadEvidence } from "@/features/evidence/evidenceClient";
import { browserAI } from "@/shared/browser/release";
import { attachmentCountMessage, attachmentFileError, attachmentRoom } from "@/shared/assistant/attachments";
import type { ComposerAttachment, ComposerExtras } from "@/shared/ui/HomeComposer";

type Send = (message: string, extras: ComposerExtras & { attachments: ComposerAttachment[] }) => Promise<boolean>;

// Both Home layouts use the same editor, including when the first message
// promotes a fresh chat into a conversation while a reply is in flight.
export function useHomeComposer(sessionId: string | null, onSend: Send) {
  const { draft, read, setText, update } = useComposerDraft(ASSISTANT_HOME_SOURCE, sessionId);

  async function addFiles(files: File[]) {
    const room = attachmentRoom(read().attachments.length);
    const accepted: Array<{ file: File; key: string }> = [];
    const skipped: string[] = [];
    const errors: string[] = [];
    for (const file of files) {
      const error = attachmentFileError(file);
      if (error || accepted.length === room) {
        skipped.push(file.name);
        if (error && !errors.includes(error)) errors.push(error);
      } else {
        accepted.push({ file, key: "upload:" + crypto.randomUUID() });
      }
    }
    const message = skipped.length
      ? [attachmentCountMessage(), "本次已加入 " + accepted.length + " 份，未加入 " + skipped.join("、") + "。", ...errors].join("")
      : "";
    // Reserve pending slots synchronously, including back-to-back drops.
    update(current => ({
      ...current, error: message,
      attachments: [...current.attachments, ...accepted.map(({ file, key }) => ({ id: key, name: file.name, uploading: true }))]
    }));
    for (const { file, key } of accepted) {
      try {
        const id = browserAI ? key : await uploadEvidence(file, {});
        const localText = browserAI ? (await file.text()).slice(0, 7000) : undefined;
        update(current => ({ ...current, attachments: current.attachments.map(attachment => attachment.id === key
          ? { id, name: file.name, ...(localText === undefined ? {} : { localText }) }
          : attachment) }));
      } catch (error) {
        update(current => ({
          ...current, attachments: current.attachments.filter(item => item.id !== key),
          error: [current.error, file.name, error instanceof Error ? error.message : "文件上传失败，请重试。"].filter(Boolean).join(" ")
        }));
      }
    }
  }

  async function submit(text: string, extras: ComposerExtras) {
    const sent = read();
    if (sent.attachments.some(item => item.uploading)) return;
    const ok = await onSend(text, { ...extras, attachments: sent.attachments });
    if (!ok) return;
    // A late success must not clear an edit, file or link added meanwhile.
    update(current => ({
      text: current.text === sent.text ? "" : current.text,
      links: current.links.filter(link => !sent.links.includes(link)),
      attachments: current.attachments.filter(item => !sent.attachments.includes(item)),
      error: current.error === sent.error ? "" : current.error
    }));
  }

  return {
    value: draft.text,
    onChange: setText,
    links: draft.links,
    onLinksChange: (links: string[]) => update(current => ({ ...current, links })),
    attachments: draft.attachments,
    onAddFiles: addFiles,
    onRemoveAttachment: (id: string) => update(current => ({
      ...current, error: "", attachments: current.attachments.filter(item => item.id !== id)
    })),
    attachmentError: draft.error,
    uploadingAttachments: draft.attachments.some(item => item.uploading),
    onSubmit: submit,
  };
}
