import { useEffect, useRef, useState } from "react";
import { classRequest } from "../classroom/client";
import { referenceBody, type PointReference } from "../learningPoints/reference";

type Props = {
  node: string;
  reference?: PointReference;
  body: string;
  disabled: boolean;
  save: (text: string, copyId?: string, upgrade?: PointReference) => Promise<boolean>;
};

export function PlatformPointBody({ node, reference, body, disabled, save }: Props) {
  const original = reference?.supplement ?? body;
  const [notes, setNotes] = useState(original);
  const [copy, setCopy] = useState<{id: string; text: string}>();
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [latest, setLatest] = useState<PointReference>();
  async function checkSource() {
    setError("");
    setChecking(true);
    try {
      const result = await classRequest<{reference?: PointReference}>("reusable-knowledge", {id:node});
      if (!result.reference) throw Error("原学习点暂不可引用，请核对可见范围。");
      setLatest(result.reference);
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法读取原点。");
    } finally {
      setChecking(false);
    }
  }
  useEffect(() => {
    if (!copy && notes === original) return;
    const protect = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [copy, notes, original]);
  const saving = useRef(false);
  async function submit(upgrade?: PointReference) {
    if (disabled || saving.current) return;
    saving.current = true;
    setError("");
    try {
      if (!await save(copy?.text ?? notes, copy?.id, upgrade))
        setError("未保存。请核对草稿版本后重试。");
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法保存学习点。");
    } finally {
      saving.current = false;
    }
  }
  return <section className="atlas-drawer-section">
    {reference && <>
      <h3>原有内容 · {reference.title}</h3>
      <p className="ct-read">{reference.description || "原版没有正文"}</p>
      <small>固定修订 · {reference.revisionId}</small>
    </>}
    {latest && reference && latest.revisionId !== reference.revisionId ? <>
      <h3>新版 · {latest.title}</h3>
      <p className="ct-read">{latest.description || "新版没有正文"}</p>
      <small>新修订 · {latest.revisionId}</small>
      <p>升级会保留已保存的本课补充和实践。请在发放前核对前置要求与成果引用。已发班级和历史提交保持不变。</p>
      <button className="atlas-secondary" disabled={disabled} onClick={() => {setLatest(undefined); setError("");}}>保留原版</button>
      <button className="atlas-secondary" disabled={disabled} onClick={() => void submit(latest)}>升级本课引用</button>
    </> : copy ? <>
      <p>将创建独立副本，学习进度不与原点互认。副本用于班级发放，公开发布前需移除或重新引用。</p>
      <label className="course-authoring-field"><span>副本正文</span>
        <textarea aria-label="副本正文" disabled={disabled} rows={6} value={copy.text}
          onChange={e => setCopy({...copy, text: e.target.value})}/>
      </label>
      <button className="atlas-secondary" disabled={disabled} onClick={() => { setCopy(undefined); setError(""); }}>取消</button>
      <button className="atlas-secondary" disabled={disabled} onClick={() => void submit()}>确认创建副本并保存</button>
    </> : <>
      <label className="course-authoring-field"><span>{reference ? "本课补充" : "副本正文"}</span>
        <textarea aria-label={reference ? "本课补充" : "副本正文"} disabled={disabled || checking} rows={5} value={notes} onChange={e => setNotes(e.target.value)}/>
      </label>
      <button className="atlas-secondary" disabled={disabled || notes === original} onClick={() => void submit()}>
        {reference ? "保存本课补充" : "保存副本正文"}
      </button>
      {reference && <button className="atlas-secondary" disabled={disabled || checking || notes !== original}
        onClick={() => void checkSource()}>{checking ? "正在核对…" : "检查原点更新"}</button>}
      {reference && latest?.revisionId === reference.revisionId && <p role="status">已是最新修订。</p>}
      {reference && <button className="atlas-secondary" disabled={disabled || checking} onClick={() => {
        setError("");
        setCopy({id: "draft-knowledge-" + crypto.randomUUID(), text: referenceBody({...reference, supplement: notes})});
      }}>创建副本并修改原文</button>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
