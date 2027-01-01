import { useEffect, useLayoutEffect, useRef, useState, type SetStateAction, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Loader2, Upload } from 'lucide-react';
import { ComposerActionButton, onComposerKeyDown } from '@/shared/ui/ComposerAction';
import './conversationWorkspace.css';

export type ConversationItem = { id: string; role: 'user' | 'assistant'; content: ReactNode };
export function ConversationWorkspace({ mode, editor, messages, loading = false, sending = false, replying = false, composerDisabled = false, error, onRetry, onSend, onStop, onAttachment, composerActions, composerNotice, children, placeholder = '发消息，继续讨论…', insertText, insertKey }: {
  editor?: { value: string; setValue(text: SetStateAction<string>): void };
  mode: 'assistant' | 'practice' | 'capability-update'; messages: ConversationItem[]; loading?: boolean; sending?: boolean; replying?: boolean; composerDisabled?: boolean;
  error?: string; onRetry?: () => void; onSend: (text: string) => Promise<boolean | void>; onStop?: () => void; onAttachment?: (file: File) => void;
  composerActions?: ReactNode; composerNotice?: ReactNode; children?: ReactNode; placeholder?: string; insertText?: string; insertKey?: string;
}) {
  const reduced = useReducedMotion();
  const [localDraft, setLocalDraft] = useState('');
  const draft = editor?.value ?? localDraft;
  const setDraft = editor?.setValue ?? setLocalDraft;
  const compact = mode === "assistant";
  const [earlier, showEarlier] = useState(false);
  const more = compact && !earlier && messages.length > 8;
  const timeline = useRef<HTMLDivElement>(null); const lastInsertKey = useRef<string | null>(null);
  const nearBottom = useRef(compact); const input = useRef<HTMLTextAreaElement>(null); const file = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (nearBottom.current) timeline.current?.scrollTo({ top: timeline.current.scrollHeight, behavior: 'instant' });
  }, [messages, sending]);
  useLayoutEffect(() => {
    const el = timeline.current;
    const field = input.current;
    if (!compact || !el || !field) return;
    function grow() {
      if (!field) return;
      field.style.height = "auto";
      field.style.height = field.scrollHeight + "px";
    }
    grow();
    if (typeof ResizeObserver === "undefined") return;
    let width = field.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width !== field.clientWidth) { width = field.clientWidth; grow(); }
      if (nearBottom.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(field);
    observer.observe(el);
    return () => observer.disconnect();
  }, [compact, draft]);
  useEffect(() => { if (!insertText || !insertKey || lastInsertKey.current === insertKey) return; lastInsertKey.current = insertKey; setDraft(current => current.trim() ? `${current.trimEnd()}\n${insertText}` : insertText); window.requestAnimationFrame(() => { input.current?.focus(); const next = input.current?.value.length ?? 0; input.current?.setSelectionRange(next, next); }); }, [insertKey, insertText, setDraft]);
  async function send() {
    const original = draft;
    const text = original.trim();
    if (!text || loading || sending || replying || composerDisabled) return;
    const focus = document.activeElement;
    if (compact && focus?.getAttribute("aria-label") === "发送对话消息") input.current?.focus({ preventScroll: true });
    nearBottom.current = true;
    // The sent text belongs to the user turn now. Clear the composer before
    // the stream starts; a rejected send restores it only when the learner has
    // not already started typing something new.
    setDraft("");
    try {
      const accepted = await onSend(text);
      if (accepted === false) setDraft(current => current ? current : original);
    } catch (error) {
      setDraft(current => current ? current : original);
      throw error;
    }
    if (document.activeElement === focus && (focus === input.current || focus?.getAttribute("aria-label") === "发送对话消息")) input.current?.focus({ preventScroll: true });
  }
  return <div className={`conversation-workspace mode-${mode}`}>
    <div className="conversation-timeline" ref={timeline} role="log" aria-label="对话时间线" aria-live="polite" tabIndex={compact ? 0 : undefined} onScroll={() => { const el = timeline.current; if (el) nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < (compact ? 20 : 100); }}>
      {loading ? <p role="status">{draft.trim() ? "正在恢复对话，草稿已保留，恢复后可发送。" : "正在恢复对话…"}</p> : null}
      {more && <button type="button" className="assistant-earlier" onClick={() => {
        nearBottom.current = false;
        showEarlier(true);
        timeline.current?.focus({ preventScroll: true });
      }}>查看更早消息</button>}
      {(more ? messages.slice(-8) : messages).map(message => <motion.article className={`conversation-message workbench-card ${message.role}`} key={message.id} initial={{ opacity: 0, y: reduced ? 0 : 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0 : .18 }}><small>{message.role === 'user' ? '你' : 'EduFlow'}</small><div className="conversation-message-content">{message.content}</div></motion.article>)}
      {children}
      {sending ? <p role="status"><Loader2 size={16} className="spin" />正在处理…</p> : null}
    </div>
    {error ? <div className="conversation-error" role="alert"><p>{error}</p>{onRetry ? <button className="atlas-secondary" onClick={onRetry} disabled={sending}>重试</button> : null}</div> : null}
    {composerNotice}
    <div className="conversation-composer composer-dock">
      {compact && composerActions}
      <textarea ref={input} rows={compact ? 1 : undefined} aria-label="对话消息" value={draft} onChange={event => setDraft(event.target.value)} placeholder={placeholder} onKeyDown={event => onComposerKeyDown(event, replying, () => void send())}/>
      <div className="conversation-composer-actions">{onAttachment ? <><button className="atlas-secondary" disabled={sending || composerDisabled} onClick={() => file.current?.click()}><Upload size={16}/>上传文件</button><input ref={file} type="file" aria-label="上传工作文件" accept=".txt,.md,.csv" hidden disabled={sending || composerDisabled} onChange={event => { const selected = event.target.files?.[0]; if (selected) onAttachment(selected); event.target.value = ''; }}/></> : null}{!compact && composerActions}<ComposerActionButton replying={replying} canSend={!loading && !sending && !composerDisabled && Boolean(draft.trim())} onSend={() => void send()} onStop={onStop} idleLabel="发送对话消息" /></div>
    </div>
  </div>;
}
