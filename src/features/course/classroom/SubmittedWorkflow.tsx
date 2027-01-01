import {ReviewState,ReviewFeedback} from "../review/ReviewControls";
import {SubmittedCases} from "../practice/SubmittedCases";
import {inputName,outputName,outputText} from "./outputPresentation";
import { SubmissionVersionSelect } from "./SubmissionVersionSelect";
import { ArtifactTrial } from "./ArtifactTrial";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ClipboardList, Play, X } from "lucide-react";
import { BrowserWorkflowApi } from "@/features/workflow/browser/BrowserWorkflowApi";
import { workflowApiV2 } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import { LiveWorkflowEditor } from "@/features/workflow/editor/v2/LiveWorkflowEditor";
import { frozenReferences } from "@/features/workflow/editor/v2/referenceDocuments";
import type { ClassReceiptSummary } from "./receiptLinks";
import {TrialContext} from "./trialContext";
import { RunSummary } from "./FrozenRunViewer";
import { PublicTaskContent } from "./AssessedBody";
import { CaseInput,TaskBrief } from "./PublishPanel";
import { SubmissionTrial } from "./SubmissionTrial";
import { statusText } from "./client";
import type { PracticeReceipt, PracticeRun, PracticeTask } from "./model";
import "./submittedWorkflow.css";

export type ClassReview = ClassSubmission | {audit:{id:string;createdAt:string;withdrawnAt:string}};
export type ClassSubmission = {
  review?:import("@/shared/learning/practiceLifecycle").ReceiptReview;
  readOnly?:boolean;
  historyOnly?: boolean;
  outputSources?:import("./outputPresentation").OutputSources;
  inputs?: {input:string;output_id?:string;task_id?:string;version:number;body:import("../learningPoints/outputSnapshot").OutputSnapshot}[];
  roundNumber?:number;
  versions: { id: string; created_at: string; status: string; withdrawn_at?: string | null; withdrawal_source?: PracticeReceipt["withdrawal_source"] }[];
  releaseId?:string;
  roundId: string; studentId: string; student: string;
  task: PracticeTask; revision: number;
  submission: PracticeReceipt & { delivery_id: string; response?: Extract<import("@/shared/learning/assignmentAttempt").AssignmentResponse,{kind:"answer"}>; artifact?: import("./workArtifact").WorkArtifact; selectedResults?:import("@/shared/learning/assignmentAttempt").SelectedResultReceipt; runs: PracticeRun[] };
};
type Props = {
  showResult?: boolean; withdrawal?: ReactNode;
  entry: ClassSubmission; run?: PracticeRun; grade?: ReactNode; onRun(id: string): void;
  taskVersions?: ClassReceiptSummary[]; onVersion(id: string): void; backLabel: string; onBack(): void;
};
type Panel = "result" | "materials" | "grade" | "trial";

export function SubmittedInputs({entry}:{entry:ClassSubmission}) {
  if(!entry.inputs?.length) return null;
  return <section><h3>随提交保留的引用</h3>
    {entry.inputs.map(item=><details key={item.input}>
      <summary>{inputName(item.input,entry.task)} · {outputName(item,entry.outputSources)} · v{item.version}</summary>
      <pre className="cw-answer-text">{outputText(item.body.value)}</pre>
    </details>)}
  </section>;
}

/** Supply a frozen document and optional review tools to the work editor. */
export function SubmittedWorkflow({ withdrawal, showResult, entry, run, grade, onRun, onVersion, taskVersions, backLabel, onBack }: Props) {
  const [panel, setPanel] = useState<Panel | null>(grade || showResult ? "result" : null);
  const [playback, setPlayback] = useState(false);
  const [trial, setTrial] = useState(false);
  const [trialTrace, setTrialTrace] = useState<PracticeRun>();
  const trigger = useRef<HTMLButtonElement>(null);
  const panelElement = useRef<HTMLElement>(null);
  const panelOpen = panel !== null;
  useEffect(() => {
    if (panelOpen) panelElement.current?.focus();
  }, [panelOpen]);
  const teacher = grade !== undefined;
  const canTrial = teacher && workflowApiV2 instanceof BrowserWorkflowApi;
  const actionLabel = teacher ? "评阅" : "任务记录";
  const caseName = (record: PracticeRun) => entry.task.cases.find(c => c.id === record.caseId)?.name ?? "案例";
  const artifact=entry.submission.artifact;
  // Export IDs and revisions are relative to the package. The receipt
  // carries the revision the learner actually selected for submission.
  const reviewPack = useMemo(() => {
    if (!artifact) return undefined;
    const {pack, revision} = artifact;
    const root = {...pack.root,
      definition:{...pack.root.definition,revision},
      editor:{...pack.root.editor,definitionRevision:revision}};
    return {...pack,root};
  }, [artifact]);
  const document=reviewPack?.root ?? run!.document;
  const previewTrace = trial && panel === "trial" ? trialTrace : undefined;
  const displayed = previewTrace ?? run;
  const references = useMemo(() => frozenReferences(reviewPack?.children ?? [], "submission"), [reviewPack]);
  function closePanel() {
    setPanel(null);
    trigger.current?.focus();
  }
  function openHistory() {
    setPlayback(false);
    setPanel(current => current === "result" ? null : "result");
  }
  const actions = <div className="cw-work-actions">
    <button type="button" ref={trigger} aria-expanded={panel !== null} onClick={() => {
      setPlayback(false);
      setPanel(current => current ? null : "result");
    }}><ClipboardList size={16}/>{actionLabel}</button>
    {canTrial && <button type="button" className="primary" onClick={() => {
      setTrial(true); setPlayback(false); setPanel("trial");
    }}><Play size={16}/>试运行</button>}
  </div>;
  const contextPanel = (panel || trial) && <aside data-wf-side-panel="" ref={panelElement} tabIndex={-1} hidden={!panel} className="cw-work-panel" aria-label={actionLabel}
    onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); closePanel(); } }}>
    <header><div><small>{entry.student} · {entry.roundNumber && <>第 {entry.roundNumber} 轮 · </>} {entry.submission.withdrawn_at ? "已撤回" : statusText(entry.submission.status)}</small><h2>{entry.task.title}</h2></div>
      <button type="button" aria-label="收起面板" onClick={closePanel}><X size={16}/></button></header>
    <div className="cw-work-fields">
      {withdrawal}
      {teacher && panel!=="grade" && <ReviewState review={entry.review}/>}
      <SubmissionVersionSelect teacher={teacher} entry={entry} taskVersions={taskVersions} onVersion={onVersion}/>
      {run&&<label>案例<select aria-label="提交的运行" value={run.runId} onChange={e => {
        setTrial(false); setTrialTrace(undefined); setPlayback(false); setPanel("result"); onRun(e.target.value);
      }}>{entry.submission.runs.map((r, i) => <option key={r.runId} value={r.runId}>{caseName(r)} · 运行 {i+1}</option>)}</select></label>}
    </div>
    <nav aria-label="任务记录内容">
      <button aria-pressed={panel === "result"} onClick={() => setPanel("result")}>提交详情</button>
      {!entry.historyOnly && <button aria-pressed={panel === "materials"} onClick={() => setPanel("materials")}>参考材料</button>}
      <button aria-pressed={panel === "grade"} onClick={() => setPanel("grade")}>教师反馈</button>
    </nav>
    {panel==="result" && artifact && <div className="cw-grade-form">
      <SubmittedInputs entry={entry}/>
      <h3>{document.definition.name} · v{artifact.revision}</h3>
      <SubmittedCases cases={entry.task.cases} rows={artifact.caseResults}/>
      <p>{document.definition.nodes.length} 个节点 · {artifact.pack.children.length} 个子流程</p>
      {entry.task.submissionMode==="definition" ? <>
        <p>仅提交工作流定义，无需运行。个人连接、运行输入、结果和日志未提交。</p>
        {!!artifact.pack.children.length && <ul>{artifact.pack.children.map(({definition})=>
          <li key={JSON.stringify([definition.workflowId,definition.revision])}>{definition.name} · v{definition.revision}</li>)}</ul>}
      </> : <p>作品包含工作流定义和资源需求。个人输入及运行结果未提交。</p>}
      <details><summary>查看作品定义</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(artifact.pack,null,2)}</pre></details>
      {entry.submission.feedback&&<p>{entry.submission.feedback}</p>}
      {teacher&&entry.review?.canGrade&&!entry.submission.withdrawn_at&&<button onClick={()=>setPanel("grade")}>填写教师反馈</button>}
    </div>}
    {panel === "result" && run && <RunSummary run={run}
      source="提交快照" playback={()=>{setPlayback(true);closePanel()}}
      input={<CaseInput input={run.input} schema={entry.task.inputSchema} example={entry.task.cases.find(c=>c.id===run.caseId)?.input}/>}
      review={<>
        <h3>教师反馈</h3><p>{entry.submission.withdrawn_at?"已撤回":statusText(entry.submission.status)}</p>
        {entry.submission.feedback&&<p>{entry.submission.feedback}</p>}
        {teacher&&entry.review?.canGrade&&!entry.submission.withdrawn_at&&<button type="button" onClick={()=>setPanel("grade")}>填写教师反馈</button>}
      </>}/>}
    {!entry.historyOnly && panel === "materials" && (artifact ? <PublicTaskContent task={entry.task}/> : <TaskBrief task={entry.task}/>)}
    {panel==="grade" && !teacher && <ReviewFeedback feedback={{criterionReview:entry.submission.criterionReview}}/>}
    {panel === "grade" && (entry.submission.withdrawn_at ? <div className="cw-grade-form"><strong>已撤回 · 撤回前{statusText(entry.submission.status)}</strong>
      {entry.submission.feedback && <p className="cw-feedback-text">{entry.submission.feedback}</p>}</div> : grade ? <TrialContext.Provider value={trialTrace}>{grade}</TrialContext.Provider> : <div className="cw-grade-form"><strong>{statusText(entry.submission.status)}</strong>
      {entry.submission.feedback && <p className="cw-feedback-text">{entry.submission.feedback}</p>}</div>)}
    {trial && reviewPack && <div hidden={panel!=="trial"}>
      <ArtifactTrial task={entry.task} pack={reviewPack} onTrace={setTrialTrace}/></div>}
    {trial && run && <div hidden={panel !== "trial"}><h3>{caseName(run)} · 试运行</h3>
      <SubmissionTrial key={run.runId} source={run} onTrace={setTrialTrace}/></div>}
  </aside>;
  return <LiveWorkflowEditor key={entry.submission.id} forceReadOnly initial={displayed?.document ?? document} ownerId={entry.studentId} snapshotRun={displayed}
    frozenRefs={displayed ? undefined : references}
    snapshotControls={{ source:previewTrace?"teaching":"submission", backLabel, actions, panel: contextPanel, playback, showTrace: !!displayed && (playback || panel === "result" || panel === "trial"), panelOpen, onHistory:openHistory, onInspect:() => setPanel(null) }}
    navigation={null} onBack={onBack} onOpen={() => undefined}/>;
}
