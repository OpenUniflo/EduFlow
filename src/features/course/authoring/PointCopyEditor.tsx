import type { MicroLearningPath } from "@/features/learning/micro/microLearning";
import { classRequest } from "../classroom/client";
import { prepareCopyPaths, selectCopySteps } from "./copyMicro";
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
  source?: string;
  course?: string;
  save: (text: string, copyId: string, seconds: number | null, paths: MicroLearningPath[]) => Promise<boolean>;
};

export function PointCopyEditor({ source, course, reference, supplement, disabled, cancel, save, saveError }: Props) {
  // One identity per editing session, including retries after an uncertain save.
  const [id] = useState(() => "draft-knowledge-" + crypto.randomUUID());
  const [text, setText] = useState(() => referenceBody({...reference, supplement}));
  const [seconds, setSeconds] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [paths, setPaths] = useState<MicroLearningPath[]>();
  const [loadError, setLoadError] = useState("");
  const [omitted, setOmitted] = useState(new Set<string>());
  const [retry, setRetry] = useState(0);
  useEffect(()=>{
    if (!source || !course) return;
    let active=true;
    setLoadError("");
    setPaths(undefined);
    setOmitted(new Set());
    classRequest<{paths:MicroLearningPath[]}>("reusable-knowledge",{id:source,copyRevision:reference.revisionId})
      .then(result=>{
        if(active) setPaths(prepareCopyPaths(result.paths,source,course,id));
      }).catch(e=>{
        if(active) setLoadError(e instanceof Error ? e.message : "读取原学习点的小练习失败。");
      });
    return ()=>{active=false;};
  },[source,course,reference.revisionId,id,retry]);
  function include(ids:string[], checked:boolean) {
    setError("");
    setOmitted(previous=>{
      const next=new Set(previous);
      for(const item of ids) {
        if(checked) next.delete(item);
        else next.add(item);
      }
      return next;
    });
  }
  const loading = !!source && !!course && !paths;
  const saving = useRef(false);
  const locked = disabled || pending;
  useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, []);
  async function confirm() {
    if (loading || disabled || saving.current || !validReading(text, seconds)) return;
    saving.current = true;
    setPending(true);
    setError("");
    try {
      if (!await save(text, id, seconds, selectCopySteps(paths ?? [],omitted))) setError("未保存。请核对草稿版本后重试。");
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法创建副本。");
    } finally {
      saving.current = false;
      setPending(false);
    }
  }
  return <>
    <p>将创建独立副本，学习进度不与原点互认。副本默认私有。公开发布需要另行核对并确认。</p>
    <label className="course-authoring-field"><span>副本正文</span>
      <textarea aria-label="副本正文" disabled={locked} rows={6} value={text} onChange={e => setText(e.target.value)}/>
    </label>
    {loading && (loadError ? <>
      <p role="alert">{loadError}</p>
      <button type="button" disabled={locked} onClick={()=>setRetry(n=>n+1)}>重新读取小练习</button>
      <button type="button" disabled={locked} onClick={()=>setPaths([])}>不复制原学习点的小练习</button>
    </> : <p role="status">正在核对原学习点的小练习…</p>)}
    {!!paths?.length && <>
      <h3>选择副本保留的小练习</h3>
      <p>取消勾选会从副本移除相应步骤。原点和已发课程保持不变。</p>
      {paths.map(path=><fieldset key={path.id} disabled={locked}>
        <legend>{path.title} · {path.required ? "必修路径" : "选做路径"}</legend>
        {path.units.map(unit=><div key={unit.id}>
          <label><input type="checkbox" checked={unit.steps.every(step=>!omitted.has(step.id))}
            onChange={e=>include(unit.steps.map(step=>step.id),e.target.checked)}/>
            {unit.title} · {unit.required ? "必修单元" : "选做单元"}</label>
          <ul>{unit.steps.map(step=><li key={step.id}>
            <label><input type="checkbox" checked={!omitted.has(step.id)}
              onChange={e=>include([step.id],e.target.checked)}/>{step.title}</label>
          </li>)}</ul>
        </div>)}
      </fieldset>)}
    </>}
    <ReadingFields body={text} disabled={locked} seconds={seconds} change={setSeconds}/>
    {(saveError || error) && <p role="alert">{saveError || error}</p>}
    <button type="button" className="atlas-secondary" disabled={locked} onClick={cancel}>取消</button>
    <button type="button" className="atlas-secondary" disabled={loading || locked || !validReading(text, seconds)} onClick={() => void confirm()}>确认创建副本并保存</button>
  </>;
}
