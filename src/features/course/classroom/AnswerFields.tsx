import { useId, useRef, useState, type ReactNode } from "react";
import { PracticeActions } from "./PracticeActions";
import { Link2, X, Paperclip } from "lucide-react";
import { Button } from "@/shared/ui/Button";

type AnswerText = { note: string; link: string };

export function AnswerFields({ draft, busy = false, edit, desk }: {
  draft: AnswerText;
  busy?: boolean;
  edit: (value: AnswerText) => void;
  desk?: { expected?: string; counter: ReactNode; privateNote?: string; workActions?: ReactNode };
}) {
  const [adding, setAdding] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const id = useId();
  const url = useRef<HTMLInputElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const open = !desk || adding || !!draft.link;
  const linkField = <div hidden={!open} className="cw-answer-url">
    <label>作品链接（可选）
      <input ref={url} data-local-answer name="work-url" type="url" autoComplete="off" spellCheck={false}
        placeholder="https://example.com/…" disabled={busy} value={draft.link}
        aria-invalid={invalid} aria-describedby={invalid || desk ? id : undefined}
        onInvalid={()=>setInvalid(true)}
        onBlur={e=>setInvalid(!e.currentTarget.validity.valid)}
        onChange={e=>{
          setInvalid(invalid && !e.target.validity.valid);
          edit({note:draft.note,link:e.target.value});
        }}/>
    </label>
    {desk && <Button size="32" variant="ghost" disabled={busy} aria-label="移除作品链接" onClick={()=>{
      setAdding(false);
      setInvalid(false);
      edit({note:draft.note,link:""});
      toggle.current?.focus();
    }}><X size={16} aria-hidden/></Button>}
    {invalid ? <small role="alert" id={id}>请输入完整链接，例如 https://example.com/</small>
      : desk && <small id={id}>请勿填写密码或私密链接。</small>}
  </div>;
  const answer = <textarea data-local-answer rows={7} disabled={busy} maxLength={12000} value={draft.note}
    name="answer" aria-label="文字说明" autoComplete="off" placeholder={desk ? "写下你的回答…" : undefined}
    onChange={e=>edit({note:e.target.value,link:draft.link})}/>;
  function addLink(){
    setAdding(true);
    requestAnimationFrame(()=>url.current?.focus());
  }
  const linkLabel=open ? "编辑作品链接" : "添加作品链接";
  if (!desk) return <><label>文字说明{answer}</label>{linkField}</>;
  return <>
    <div className="cw-desk-toolbar">
      <h2>{desk.privateNote ? "我的练习" : "我的回答"}</h2>
      {desk.workActions ? <PracticeActions trigger={toggle} label="添加作品" icon={<Paperclip size={16} aria-hidden/>} disabled={busy}>
        <Button variant="ghost" icon={<Link2 size={16} aria-hidden/>} onClick={addLink}>
          {open?"编辑外部链接":"添加外部链接"}
        </Button>
        {desk.workActions}
      </PracticeActions> : <Button size="32" variant="ghost" ref={toggle} disabled={busy} aria-expanded={open}
        icon={<Link2 size={16} aria-hidden/>} onClick={addLink}>{linkLabel}</Button>}
    </div>
    <p className="cw-expected">{desk.privateNote ?? (desk.expected ? "请提交"+desk.expected : "填写文字或作品链接，交给教师批阅。")}</p>
    {linkField}
    <div className="cw-writing">
      {answer}
      <div className="cw-writing-meta"><span>{desk.privateNote ? "无需提交" : "草稿仅在当前标签页保留"}</span>{desk.counter}</div>
    </div>
  </>;
}
