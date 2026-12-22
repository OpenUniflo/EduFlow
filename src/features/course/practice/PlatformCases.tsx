import {matchesPlatformCase} from "./platformCaseRun";
import {useEffect,useState} from "react";
import {createPortal} from "react-dom";
import {WorkflowV2Route} from "../../workflow/pages/WorkflowV2Entry";
import type {WorkflowRunV2} from "../../workflow/domain/v2/types";
import {useCaseFiles,checkCase} from "../classroom/CaseFiles";
import {browserApi} from "../classroom/taskReview";
import {sameInput,type PracticeRun} from "../classroom/model";
import type {OutputContext} from "../classroom/usePracticeInputs";

type Props={
  d:Pick<OutputContext,"id"|"releaseId"|"task">; courseRevision?:string; owner:string; workflowId:string; inputs:Record<string,string>;
  verify:(id:string)=>Promise<void>; disabled:boolean;
  selected?:PracticeRun; clear:()=>void;
  select:(run:WorkflowRunV2,row:PracticeRun)=>void;
};

export function PlatformCases({d,courseRevision,owner,workflowId,inputs,verify,disabled,select,selected,clear}:Props) {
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
      if(current)setHistory({key,items:result.items});
    }).catch(()=>{if(current)setHistory({key,items:[],error:true});});
    return ()=>{current=false;};
  },[canvas,key,workflowId,reload]);
  const previous=history?.key===key ? history.items.filter(run=>matchesPlatformCase(run,workflowId,context)) : [];
  useEffect(()=>{
    if(selected && (selected.caseId!==sample || !sameInput(selected.input,current?.input)))clear();
  },[selected,sample,current,clear]);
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
      <select disabled={busy || disabled || uploading || !ready(sample)} value={selected?.runId??""}
        onChange={e=>e.target.value?void accept(e.target.value):clear()}>
        <option value="">选择符合当前案例和引用版本的运行</option>
        {previous.map(run=><option key={run.runId} value={run.runId}>v{run.revision} · {new Date(run.finishedAt??run.createdAt).toLocaleString()}</option>)}
      </select>
    </label>}
    {error && <p role="alert">{error}</p>}
    {canvas && current && createPortal(<div className="cw-run-workspace rf-work ef-platform-canvas" role="dialog" aria-modal="true" aria-label="运行课程案例">
      <WorkflowV2Route ownerId={owner} workflowId={workflowId} navigation={null}
        onBack={()=>show(false)} onOpen={()=>show(false)} assignmentRunLabel="选用本次运行"
        onAssignmentRun={id=>void accept(id)} launchContext={context} trialInput={current.input}/>
    </div>,document.body)}
  </>;
}
