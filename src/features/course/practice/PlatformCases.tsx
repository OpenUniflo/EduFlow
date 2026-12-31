import {matchesPlatformCase} from "./platformCaseRun";
import {useEffect,useState,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {WorkflowV2Route} from "../../workflow/pages/WorkflowV2Entry";
import {WorkflowWorkspace} from "@/features/workflow/editor/v2/WorkflowWorkspace";
import {courseEditionLabel} from "@/shared/learning/courseLocations";
import {practiceLabel} from "../classroom/labels";
import type {WorkflowRunV2} from "../../workflow/domain/v2/types";
import {useCaseFiles,checkCase} from "../classroom/CaseFiles";
import {browserApi} from "../classroom/taskReview";
import {sameInput,type PracticeRun} from "../classroom/model";
import type {OutputContext} from "../classroom/usePracticeInputs";

type Props={
  d:Pick<OutputContext,"id"|"releaseId"|"task">; courseRevision?:string; owner:string; workflowId:string; inputs:Record<string,string>;
  verify:(id:string,phase?:"launch")=>Promise<void>; disabled:boolean;
  syncHistory:(items:WorkflowRunV2[])=>void;
  selected?:PracticeRun[]; clear:(id:string)=>void;
  select:(run:WorkflowRunV2,row:PracticeRun)=>void;
};

/** Share the class editor's workspace slots. Launch, input verification and
 * the selected run remain owned by the platform attempt. */
function PlatformWorkspace({label,caseName,revision,children}:{
  label:string;caseName?:string;revision?:string;children:ReactNode;
}) {
  return createPortal(<div className="cw-run-workspace rf-work ef-platform-canvas" role="dialog" aria-modal="true" aria-label={label}>
    <WorkflowWorkspace.Provider value={{back:"返回"+practiceLabel,caseName,
      badge:caseName && <span className="wf-context-caption">{[caseName,courseEditionLabel(revision)].filter(Boolean).join(" · ")}</span>}}>
      {children}
    </WorkflowWorkspace.Provider>
  </div>,document.body);
}

/** Editing the learner's saved definition never depends on an execution. */
export function DefinitionWorkspace({owner,workflowId,open,disabled,report}:{
  owner:string;workflowId:string;open:()=>Promise<void>;disabled:boolean;report:(message:string)=>void;
}) {
  const [canvas,show]=useState(false);
  const [busy,setBusy]=useState(false);
  async function edit(){
    setBusy(true);report("");
    try {await open();show(true);}
    catch(error){report(error instanceof Error?error.message:"无法打开作品，请重试。");}
    finally{setBusy(false);}
  }
  return <>
    <button type="button" className="ef-ui-btn ef-ui-btn--secondary" disabled={disabled || busy} onClick={()=>void edit()}>
      进入工作流画布
    </button>
    {canvas && <PlatformWorkspace label="编辑工作流定义">
      <WorkflowV2Route ownerId={owner} workflowId={workflowId} navigation={null}
        onBack={()=>show(false)} onOpen={()=>show(false)}/>
    </PlatformWorkspace>}
  </>;
}

export function PlatformCases({d,courseRevision,owner,workflowId,inputs,verify,disabled,select,selected,clear,syncHistory}:Props) {
  const {task,ready,ui,uploading}=useCaseFiles(owner,d);
  const [sample,choose]=useState(task.cases[0]?.id);
  const [canvas,show]=useState(false);
  const [error,fail]=useState("");
  const [busy,setBusy]=useState(false);
  const current=task.cases.find(c=>c.id===sample);
  const context={courseRevision,courseId:task.courseId,assignmentId:task.id,workflowTemplateId:task.workflowTemplateId,
    releaseId:d.releaseId,caseId:sample,outputInputs:inputs};
  const [history,setHistory]=useState<{key:string;items:WorkflowRunV2[];error?:boolean}>();
  const [reload,refresh]=useState(0);
  const key=JSON.stringify([owner,d.releaseId,workflowId]);
  useEffect(()=>{
    if(canvas)return;
    let current=true;
    void browserApi().history(workflowId).then(result=>{
      if(!current)return;
      syncHistory(result.items);
      setHistory({key,items:result.items});
    }).catch(()=>{if(current)setHistory({key,items:[],error:true});});
    return ()=>{current=false;};
  },[canvas,key,workflowId,reload,syncHistory]);
  useEffect(()=>{
    const onFocus=()=>refresh(value=>value+1);
    window.addEventListener("focus",onFocus);
    return ()=>window.removeEventListener("focus",onFocus);
  },[]);
  const previous=history?.key===key ? history.items.filter(run=>matchesPlatformCase(run,workflowId,context)) : [];
  const chosen=selected?.slice().reverse().find(row=>row.caseId===sample);
  useEffect(()=>{
    for(const row of selected??[]) {
      const expected=task.cases.find(c=>c.id===row.caseId);
      if(!expected || !sameInput(row.input,expected.input))clear(row.runId);
    }
  },[selected,task,clear]);
  async function open(){
    if(!current)return;
    setBusy(true);fail("");
    try {await verify(workflowId);checkCase(current.input);show(true);}
    catch(e){fail((e as Error).message);}
    finally{setBusy(false);}
  }
  async function accept(id:string) {
    if(!current || busy)return;
    setBusy(true);fail("");
    try {
      await verify(workflowId);
      const api=browserApi();
      const run=(await api.history(workflowId)).items.find(r=>r.runId===id);
      const row=await api.classRun(id,sample,context);
      if(!run || !matchesPlatformCase(run,workflowId,context) || !sameInput(row.input,current.input))
        throw Error("这次运行与当前案例或引用版本不一致，请使用指定输入重新运行。");
      select(run,{...row,outputInputs:inputs});
    } catch(e){fail((e as Error).message);}
    finally{show(false);setBusy(false);}
  }
  return <>
    {ui}
    <label>测试案例<select value={sample} onChange={e=>choose(e.target.value)}>
      {task.cases.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
    </select></label>
    <button type="button" disabled={busy || disabled || uploading || !current || !ready(sample)}
      onClick={()=>void open()}>{task.outputContract?.references.length ? "带入案例和引用成果运行" : "带入案例运行"}</button>
    {history?.key===key && history.error && <p role="alert">无法读取本机运行记录。
      <button type="button" onClick={()=>refresh(n=>n+1)}>重试</button></p>}
    {!!previous.length && <label>恢复本机运行
      <select disabled={busy || disabled || uploading || !ready(sample)} value={chosen?.runId??""}
        onChange={e=>e.target.value?void accept(e.target.value):chosen && clear(chosen.runId)}>
        <option value="">选择符合当前案例和引用版本的运行</option>
        {previous.map(run=><option key={run.runId} value={run.runId}>v{run.revision} · {new Date(run.finishedAt??run.createdAt).toLocaleString()}</option>)}
      </select>
    </label>}
    {selected && <>
      {task.submissionMode==="definition"
        ? <p>案例仅供本机练习。选用的运行不会随定义提交。</p>
        : task.submissionMode==="results" && !task.minimumRuns
          ? <p>每个要求提交结果的案例选择一次有效运行。修改工作流后请重新运行。</p>
          : <p>已选 {selected.length} 次运行，至少需要 {Math.max(task.minimumRuns,task.cases.length)} 次。每个案例都要运行，修改工作流逻辑后需重新选择。</p>}
      {task.cases.map(c=><div key={c.id}>{c.name} · {selected.some(r=>r.caseId===c.id)?"已选":task.submissionMode==="results" && !task.minimumRuns && !task.resultFields?.some(f=>f.caseId===c.id)?"可选练习":"待运行"}
        {selected.filter(r=>r.caseId===c.id).map(r=><button key={r.runId} type="button" disabled={busy || disabled}
          onClick={()=>clear(r.runId)}>移除 v{r.document.definition.revision} · {new Date(r.finishedAt).toLocaleTimeString()}</button>)}
      </div>)}
    </>}
    {error && <p role="alert">{error}</p>}
    {canvas && current && <PlatformWorkspace label="运行课程案例" caseName={current.name} revision={courseRevision}>
      <WorkflowV2Route ownerId={owner} workflowId={workflowId} navigation={null}
        onBack={()=>show(false)} onOpen={()=>show(false)} assignmentRunLabel="选用本次运行"
        verifyInputs={async()=>{
          try {await verify(workflowId,"launch");}
          catch(e){fail((e as Error).message);show(false);throw e;}
        }}
        onAssignmentRun={id=>void accept(id)} launchContext={context} trialInput={current.input}/>
    </PlatformWorkspace>}
  </>;
}
