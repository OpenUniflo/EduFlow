import { ReadingFields } from "./ReadingFields";
import { validReading } from "./readingRequirement";
import { useEffect, useRef, useState } from "react";
import { referenceBody, type PointReference } from "../learningPoints/reference";

type Props = {
  reference: PointReference;
  supplement: string;
  disabled: boolean;
  saveError?: string;
  cancel: () => void;
  save: (text: string, copyId: string, seconds: number | null) => Promise<boolean>;
};

export function PointCopyEditor({ reference, supplement, disabled, cancel, save, saveError }: Props) {
  // One identity per editing session, including retries after an uncertain save.
  const [id] = useState(() => "draft-knowledge-" + crypto.randomUUID());
  const [text, setText] = useState(() => referenceBody({...reference, supplement}));
  const [seconds, setSeconds] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const locked = disabled || pending;
  useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, []);
  async function confirm() {
    if (disabled || saving.current || !validReading(text, seconds)) return;
    saving.current = true;
    setPending(true);
    setError("");
    try {
      if (!await save(text, id, seconds)) setError("未保存。请核对草稿版本后重试。");
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法创建副本。");
    } finally {
      saving.current = false;
      setPending(false);
    }
  }
  return <>
    <p>将创建独立副本，学习进度不与原点互认。副本用于班级发放，公开发布前需移除或重新引用。</p>
    <label className="course-authoring-field"><span>副本正文</span>
      <textarea aria-label="副本正文" disabled={locked} rows={6} value={text} onChange={e => setText(e.target.value)}/>
    </label>
    <ReadingFields body={text} disabled={locked} seconds={seconds} change={setSeconds}/>
    {(saveError || error) && <p role="alert">{saveError || error}</p>}
    <button type="button" className="atlas-secondary" disabled={locked} onClick={cancel}>取消</button>
    <button type="button" className="atlas-secondary" disabled={locked || !validReading(text, seconds)} onClick={() => void confirm()}>确认创建副本并保存</button>
  </>;
}
