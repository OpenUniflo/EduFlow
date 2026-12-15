import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import type { JsonValue, WorkflowDefinitionV2, WorkflowStepV2 } from "../../domain/v2/types";

export type WorkflowSnapshotRun = {
  runId: string;
  startedAt: string;
  input: JsonValue;
  steps: WorkflowStepV2[];
  references: WorkflowDefinitionV2[];
};

export function SnapshotPlayback({steps, onStep}: {
  steps: WorkflowStepV2[];
  onStep(step: WorkflowStepV2): void;
}) {
  const [cursor, setCursor] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const onStepRef = useRef(onStep);
  useEffect(() => { onStepRef.current = onStep; }, [onStep]);
  useEffect(() => {
    if (cursor >= 0 && steps[cursor]) onStepRef.current(steps[cursor]);
  }, [cursor, steps]);
  useEffect(() => {
    if (!playing) return;
    if (cursor >= steps.length - 1) { setPlaying(false); return; }
    const timer = window.setTimeout(() => setCursor(current => current + 1), 1100);
    return () => window.clearTimeout(timer);
  }, [cursor, playing, steps.length]);
  if (!steps.length) return null;
  return <div className="wf-snapshot-playback" role="group" aria-label="执行回放">
    <button type="button" onClick={() => {
      if (!playing && (cursor < 0 || cursor >= steps.length - 1)) setCursor(0);
      setPlaying(!playing);
    }}>{playing ? <Pause size={14}/> : <Play size={14}/>} {playing ? "暂停回放" : "回放本次运行"}</button>
    <button aria-label="上一步" disabled={cursor <= 0} onClick={() => { setPlaying(false); setCursor(cursor - 1); }}><ChevronLeft size={14}/></button>
    <span>{cursor < 0 ? steps.length + " 个执行步骤" : (cursor + 1) + " / " + steps.length}</span>
    <button aria-label="下一步" disabled={cursor >= steps.length - 1} onClick={() => { setPlaying(false); setCursor(cursor + 1); }}><ChevronRight size={14}/></button>
  </div>;
}
