import {useState} from "react";
import {createPortal} from "react-dom";
import {WorkflowV2Route} from "../../workflow/pages/WorkflowV2Entry";
import type {WorkflowRunV2} from "../../workflow/domain/v2/types";
import {useCaseFiles,checkCase} from "../classroom/CaseFiles";
import {browserApi} from "../classroom/taskReview";
import {sameInput,type PracticeRun} from "../classroom/model";
import type {OutputContext} from "../classroom/usePracticeInputs";

type Props={
  d:OutputContext; owner:string; workflowId:string; inputs:Record<string,string>;
  verify:(id:string)=>Promise<void>; disabled:boolean;
  select:(run:WorkflowRunV2,row:PracticeRun)=>void;
};

export function PlatformCases({d,owner,workflowId,inputs,verify,disabled,select}:Props) {
  const {task,ready,ui,uploading}=useCaseFiles(owner,d);
  const [sample,choose]=useState(task.cases[0]?.id);
  const [canvas,show]=useState(false);
  const [error,fail]=useState("");
  const [busy,setBusy]=useState(false);
  const current=task.cases.find(c=>c.id===sample);
  const context={courseId:task.courseId,assignmentId:task.id,workflowTemplateId:task.workflowTemplateId,
    releaseId:d.releaseId,caseId:sample,outputInputs:inputs};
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
      if(!run || run.mode!=="live" || run.workflowId!==workflowId || run.launchContext?.deliveryId ||
        run.launchContext?.releaseId!==d.releaseId || run.launchContext.caseId!==sample ||
        !sameInput(run.launchContext.outputInputs,inputs) || !sameInput(row.input,current.input))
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
      onClick={()=>void open()}>带入案例和引用成果运行</button>
    {error && <p role="alert">{error}</p>}
    {canvas && current && createPortal(<div className="cw-run-workspace rf-work ef-platform-canvas" role="dialog" aria-modal="true" aria-label="运行课程案例">
      <WorkflowV2Route ownerId={owner} workflowId={workflowId} navigation={null}
        onBack={()=>show(false)} onOpen={()=>show(false)} assignmentRunLabel="选用本次运行"
        onAssignmentRun={id=>void accept(id)} launchContext={context} trialInput={current.input}/>
    </div>,document.body)}
  </>;
}
