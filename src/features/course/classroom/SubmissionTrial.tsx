import { fileIssue, isLocalFileUsed, obj } from "@/features/workflow/domain/v2/files";
import { useEffect, useState } from "react";
import { BrowserWorkflowApi } from "@/features/workflow/browser/BrowserWorkflowApi";
import { workflowApiV2 } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import { SchemaForm } from "@/features/workflow/editor/v2/SchemaForm";
import type { JsonValue, WorkflowThreadV2 } from "@/features/workflow/domain/v2/types";
import { RunSummary } from "./FrozenRunViewer";
import type { PracticeRun } from "./model";

export function SubmissionTrial({source,onTrace}: {source: PracticeRun; onTrace(trace: PracticeRun): void}) {
  const [files,setFiles] = useState<JsonValue>({});
  const [ready,start] = useState(false);
  const [error,setError] = useState("");
  const keys = Object.keys(obj(source.input)).filter(key => isLocalFileUsed(obj(source.input)[key]));
  if (!keys.length) return <Trial source={source} onTrace={onTrace}/>;
  const fields = obj(source.document.definition.inputSchema.properties);
  const properties = Object.fromEntries(keys.map(key=>[key, fields[key]]));
  const invalid = keys.some(key=>!obj(fields[key])["x-file"] || !!fileIssue(obj(fields[key]),obj(files)[key]));
  if (!ready) return <section><p>学生使用了本机文件。请用自己的测试文件和个人模型复跑。</p>
    <SchemaForm schema={{type:"object",properties,required:keys,additionalProperties:false}}
      label="教师测试文件" value={files} onChange={setFiles} onInvalid={setError}/>
    {error && <p role="alert">{error}</p>}
    <button disabled={invalid || !!error} onClick={()=>start(true)}>使用我的文件试运行</button></section>;
  return <Trial source={{...source,input:{...obj(source.input),...obj(files)}}} onTrace={onTrace}/>;
}

export function Trial({ source: submitted, onTrace }: { source: PracticeRun; onTrace(trace: PracticeRun): void }) {
  const [source] = useState(submitted);
  const [attempt, restart] = useState(0);
  const [record, setRecord] = useState<PracticeRun>();
  const [thread, setThread] = useState<WorkflowThreadV2>();
  const [answer, setAnswer] = useState<JsonValue>({});
  const [error, fail] = useState("");
  const [answerError, setAnswerError] = useState("");
  const [resuming, setResuming] = useState(false);
  const [running,setRunning] = useState(true);
  const [steps, setSteps] = useState(0);
  const api = workflowApiV2;
  useEffect(() => {
    if (!(api instanceof BrowserWorkflowApi)) return;
    let active = true;
    let runId = "";
    let finished = false;
    let timer: number;
    let sequence = -1;
    onTrace({ ...source, runId:"trial-pending", output:null, steps:[] });
    setRunning(true);
    setThread(undefined);
    setSteps(0);
    fail("");
    setAnswerError("");
    async function observe() {
      try {
        const state = await api.run(runId);
        if (!active) return;
        if (state.status === "success") {
          const trace = await api.steps(runId);
          if (active) {
            const result = { ...source, runId, output:state.output ?? null, steps:trace.items,
              startedAt:state.startedAt ?? state.createdAt, finishedAt:state.finishedAt! };
            setRunning(false);
            setRecord(result);
            onTrace(result);
          }
          finished = true;
          return;
        }
        if (state.status === "waiting") {
          const pending = await api.thread(runId);
          if (!active) return;
          if (pending.status === "expired") throw new Error("确认已过期，请重新试运行。");
          setThread(previous => previous?.checkpointId === pending.checkpointId ? previous : pending);
        } else if (state.status !== "running" && state.status !== "queued") {
          finished = true;
          throw new Error(state.error?.message ?? "试运行已结束，未生成输出。");
        } else setThread(undefined);
        if (state.lastSeq !== sequence) {
          const trace = await api.steps(runId);
          if (!active) return;
          sequence = state.lastSeq;
          setSteps(trace.items.length);
          onTrace({ ...source, runId, output:null, steps:trace.items, startedAt:state.startedAt ?? state.createdAt });
        }
        timer = window.setTimeout(observe, 450);
      } catch (e) { if (active) {setRunning(false);fail((e as Error).message);} }
    }
    void api.trialSnapshot(source.document, source.references, source.input).then(async started => {
      runId = started.runId;
      if (active) await observe();
      else await api.cancel(runId);
    }).catch(e => { if (active) {setRunning(false);fail(e.message);} });
    return () => {
      active = false;
      window.clearTimeout(timer);
      if (runId && !finished) void api.cancel(runId).catch(() => {});
    };
  }, [source, attempt, api, onTrace]);

  const interrupt = thread?.interrupts[0];
  async function resume() {
    if (!thread || !interrupt || resuming) return;
    setResuming(true);
    try {
      await api.resumeThread(thread.threadId, thread.checkpointId, { [interrupt.id]: answer }, thread.currentRunId);
      setThread(undefined);
      setAnswer({});
      setAnswerError("");
    } catch (e) { setAnswerError((e as Error).message); }
    finally { setResuming(false); }
  }
  return <section aria-label="试运行结果">
    {(record || error) && <button className="cw-trial-retry" disabled={running} onClick={() => {setRunning(true);restart(n => n + 1)}}>{running ? "试运行中…" : "重新试运行"}</button>}
    {error ? <p role="alert">{error}</p> : interrupt ?
      <><SchemaForm key={thread!.checkpointId} schema={interrupt.schema} value={answer} onChange={setAnswer}
        label={interrupt.title} onInvalid={setAnswerError}/>
        {answerError && <p role="alert">{answerError}</p>}
        <button disabled={resuming} onClick={resume}>确认并继续</button></> :
      running && <p role="status">正在执行当前案例 · 已完成 {steps} 个步骤</p>}
    {record && <>{(running || error) && <strong>上次成功结果 · 非本次输出</strong>}<RunSummary run={record} source="试运行"/></>}
  </section>;
}
