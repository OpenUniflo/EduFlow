import { AssessedPreview } from "./AssessedPreview";
import { learnerPracticeBrief } from "../practice/practiceModel";
import { CaseInput, TaskBrief } from "./PublishPanel";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FrozenRunViewer } from "./FrozenRunViewer";
import { templateDocuments } from "@/features/workflow/domain/v2/templateResources";
import { workflowApiV2 } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import {simulateCourse} from "./courseSimulation";
import {SimulationInputFields} from "./SimulationInputFields";
import {SimulationOriginals} from "./SimulationOriginals";
import {initialScenario,simulateReceipt} from "./simulationTimeline";
import {SimulationAnswer,useSimulationWork,type Scenario} from "./SimulationWork";
import {simulationActivities,type TeachingEdition} from "./simulationActivities";
import { classRequest,useClassData } from "./client";
import { CaseProgress, TaskFooter, TaskScreen } from "./TaskScreen";
import type { PracticeTask } from "./model";

type TaskVersion={id:string;classId:string;className:string;revision:number;roundId:string;roundNumber:number};

// A roster link names an exact issue. The brief cached in the roster cannot
// grant access or supply prerequisites when that issue is no longer readable.
export function IssuedTaskPreview({owner,course,task,roundId,revision,close}:{
  owner:string;course:string;task:string;roundId:string;revision:number;close():void;
}){
  const [edition,choose]=useState<string>();
  const [facts,set]=useState(initialScenario);
  const versions=useClassData<{editions:TaskVersion[]}>("task-editions",{course,task},0,true,owner);
  const selected=versions.data?.editions.find(e=>edition===undefined ? e.revision===revision && e.roundId===roundId : e.id===edition);
  const query=useClassData<TeachingEdition>("teaching-edition",{course,scope:"class",classId:selected?.classId??"",
    revision:String(selected?.revision),release:selected?.id??""},0,!!selected,owner);
  const scope=query.data;
  const source=scope?.tasks.find(item=>item.id===task && item.releaseId===selected?.id);
  const picker=versions.data && <label>题面版本 <select value={selected?.id??""} onChange={e=>{set(initialScenario());choose(e.target.value);}}>
    {!selected && <option value="" disabled>请选择发放版本</option>}
    {versions.data.editions.map(v=><option key={v.id} value={v.id}>{v.className} · 第 {v.roundNumber} 轮 · v{v.revision}</option>)}
  </select></label>;
  if(!scope || !selected || !source){
    const problem=versions.error || query.error || (versions.data && !selected ? "不能确认原班级和发放轮次。" :
      scope && !source?"原发放的任务内容不完整，请核对题面。":"");
    return <main className="cw-page">{picker}<p role={problem?"alert":"status"}>{problem||"正在核对发布版本…"}</p>
      <button onClick={close}>返回班级提交</button></main>;
  }
  const {requirements,paths,micro,tasks}=scope;
  const simulation=simulateCourse(requirements,tasks,course,selected.revision,simulationActivities(requirements,paths,micro),facts,scope);
  const decision=simulation.eligibility(source);
  return <TeacherTaskPreview key={JSON.stringify([selected.id,decision.reason,decision.inputChecks.map(check=>!check.reason)])} draft={source} close={close}
    picker={<>{picker}<SimulationOriginals task={source} issues={scope.issues} facts={facts} change={set}/>
      <SimulationInputFields task={source} checks={decision.inputChecks} inputs={facts.inputs} change={inputs=>set({...facts,inputs})}/></>}
    change={status=>set({...facts,tasks:{...facts.tasks,[task]:status},timeline:simulateReceipt(facts,task,status)})}
    fromQueue initialRelease={selected.revision} frozen={{id:selected.id,className:selected.className,roundNumber:selected.roundNumber}} simulation={decision}/>;
}

export function TeacherTaskPreview({draft:task,close,initialRelease,frozen,simulation,picker,catalogVersion,fromQueue,change}: Pick<Scenario,"simulation"|"change"> & {
  draft:PracticeTask;close():void;catalogVersion?:string;initialRelease?:number;frozen?:{id:string;className:string;roundNumber?:number};picker?:ReactNode;fromQueue?:boolean;
}) {
  const work=useSimulationWork({task,simulation,change});
  const release=frozen?.id;
  const label=frozen?frozen.className+" · v"+initialRelease+(frozen.roundNumber?" · 第 "+frozen.roundNumber+" 轮":""):catalogVersion?"平台当前发布版":"当前草稿";
  const version = <>{picker}<small role="status">{label} · 只读模拟 · {simulation.reason||simulation.cta}
    {!simulation.canReview && " · 无法确认本版评阅权限或验收标准，暂不能模拟评价。"}
    {!!simulation.missingInputs.length && <>{task.mode==="instruction"?" · 提交前需选用成果 ":" · 运行前需选用成果 "}{simulation.inputReasons.join("、")}
      {task.submissionMode==="definition"&&!simulation.missingSubmissionInputs.length&&" · 仅交定义无需案例输入"}</>}</small></>;
  const [inspect,show]=useState("");
  const [starter,setStarter]=useState<PracticeTask["starter"]>();
  const [problem,fail]=useState("");
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    if(!inspect)return;
    const modal=dialog.current;
    modal?.showModal();
    return ()=>modal?.close();
  },[inspect]);
  const selectedCase=task.cases.find(c=>c.id===inspect);
  useEffect(()=>{
    let live=true;setStarter(undefined);fail("");
    if(inspect&&(task.guidance??task.rubric)?.source!=="choose"){
      const source=release?classRequest<{starter:PracticeTask["starter"]}>("preview-starter",{id:release}).then(r=>r.starter):
        workflowApiV2.template(task.workflowTemplateId,"course").catch(()=>workflowApiV2.template(task.workflowTemplateId,"starter")).then(templateDocuments);
      source.then(v=>{if(live)setStarter(v)}).catch(e=>{if(live)fail(e.message)});
    }
    return ()=>{live=false;};
  },[release,inspect,task.workflowTemplateId]);
  if (task.mode==="instruction") {
    const brief=learnerPracticeBrief(task);
    return <main className="cw-page cw-answer-page"><article className="cw-answer">
      <header><button onClick={close}>返回</button><span>{task.courseTitle}</span>{version}</header>
      <div className="cw-desk-heading"><h1>{task.title}</h1></div>
      <div className="cw-desk">
        <section className="cw-reading">
          <h2>任务说明</h2>
          <p className="cw-prompt">{brief.description}</p>
          <TaskBrief task={task} selfCheck/>
        </section>
        <section className="cw-writing-side">
          <h2>提交要求</h2>
          {brief.expectedOutput && <p>{brief.expectedOutput}</p>}
          <SimulationAnswer simulation={simulation} change={change}/>
        </section>
      </div>
    </article></main>;
  }
  if ((task.guidance??task.rubric)) return <AssessedPreview work={work} key={release??"draft"} task={task} close={close} initialRelease={fromQueue?initialRelease:undefined}
   edition={version}/>
  return <main className="cw-page cw-task-page">
    <TaskScreen preview task={task} context={task.courseTitle + " · " + label}
      tools={<>{version}
      <button onClick={close}>{fromQueue?"返回班级提交":"返回课程"}</button></>}
      work={<>{work.controls}
        {!work.submitted && <CaseProgress preview disabled={!simulation.canStart}
          simulateRun={work.canRun?id=>work.run([id]):undefined} missingInputs={simulation.missingInputs}
          task={task} counts={work.counts} open={show}/>}
      </>}
      footer={<TaskFooter task={task} counts={work.counts} submitted={work.submitted} preview
        disabled={!work.canPrepare} submit={work.prepare}/>} />
    {selectedCase&&<dialog ref={dialog} aria-label="示例工作流" onCancel={()=>show("")} className="cw-card cw-example-dialog"><header><h2>示例作品 · {selectedCase.name}</h2><button onClick={()=>show("")}>关闭示例</button></header>
      <p>教师预览 · 仅查看题面输入和起步工作流设计</p>
      <CaseInput input={selectedCase.input} schema={task.inputSchema ?? starter?.root.definition.inputSchema}/>
      {starter&&<FrozenRunViewer key={selectedCase.id} example context={task.title+" · "+selectedCase.name} run={{caseId:selectedCase.id,runId:"preview",startedAt:"",finishedAt:"",input:selectedCase.input,output:null,steps:[],document:starter.root,references:starter.children.map(c=>c.definition)}}/>}
      {problem&&<p role="alert">{problem}</p>}</dialog>}
  </main>;
}
