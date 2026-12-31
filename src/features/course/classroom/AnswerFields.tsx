type AnswerText = { note: string; link: string };

export function AnswerFields({ draft, busy = false, edit }: {
  draft: AnswerText;
  busy?: boolean;
  edit: (value: AnswerText) => void;
}) {
  return <>
    <label>文字说明<textarea data-local-answer rows={7} disabled={busy} maxLength={12000} value={draft.note}
      onChange={e=>edit({note:e.target.value,link:draft.link})}/></label>
    <label>作品链接（可选）<input data-local-answer type="url" placeholder="https://" disabled={busy} value={draft.link}
      onChange={e=>edit({note:draft.note,link:e.target.value})}/></label>
  </>;
}
