import { AssessedPreview } from "./AssessedPreview";
import { CaseInput, TaskBrief } from "./PublishPanel";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FrozenRunViewer } from "./FrozenRunViewer";
import { templateDocuments } from "@/features/workflow/domain/v2/templateResources";
import { workflowApiV2 } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import {simulateCourse} from "./courseSimulation";
import {SimulationInputFields} from "./SimulationInputFields";
import {SimulationOriginals} from "./SimulationOriginals";
import {initialScenario} from "./simulationTimeline";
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
    fromQueue initialRelease={selected.revision} frozen={{id:selected.id,className:selected.className,roundNumber:selected.roundNumber}} simulation={decision}/>;
}

export function TeacherTaskPreview({draft:task,close,initialRelease,frozen,simulation,picker,catalogVersion,fromQueue}: {
  simulation:ReturnType<ReturnType<typeof simulateCourse>["eligibility"]>;
  draft:PracticeTask;close():void;catalogVersion?:string;initialRelease?:number;frozen?:{id:string;className:string;roundNumber?:number};picker?:ReactNode;fromQueue?:boolean;
}) {
  const [state,simulate]=useState("未运行");
  const release=frozen?.id;
  const submitBlocked=!simulation.canPrepareSubmit;
  const runBlocked=!simulation.canRun;
  const label=frozen?frozen.className+" · v"+initialRelease+(frozen.roundNumber?" · 第 "+frozen.roundNumber+" 轮":""):catalogVersion?"平台当前发布版":"当前草稿";
  const version = <>{picker}<small role="status">{label} · 只读模拟 · {simulation.reason||simulation.cta}
    {!simulation.canReview && " · 无法确认本版评阅权限或验收标准，暂不能模拟评价。"}
    {!!simulation.missingInputs.length && <>{task.mode==="instruction"?" · 提交前需选用成果 ":" · 运行前需选用成果 "}{simulation.inputReasons.join("、")}
      {task.submissionMode==="definition"&&!simulation.missingSubmissionInputs.length&&" · 仅交定义无需案例输入"}</>}</small></>;
  const finished = state === "全部已运行" || state === "已提交";
  const counts: number[] = task.cases.map((_,i) => finished || (state === "缺一个案例" && i < task.cases.length-1) ? 1 : 0);
  if (finished && counts.length) counts[0]+=Math.max(0,task.minimumRuns-counts.length);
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
  if (task.mode==="instruction") return <main className="cw-page"><article className="cw-answer">
    <button onClick={close}>返回</button>
    <p>{task.courseTitle} · {frozen?.className} · 只读预览 {initialRelease && "v"+initialRelease}</p>
    {version}<h1>{task.title}</h1><section className="cw-card"><TaskBrief task={task}/></section>
    <h2>我的回答</h2>
    <label>文字说明<textarea disabled rows={5}/></label>
    <label>作品链接（可选）<input disabled type="url" placeholder="https://"/></label>
    <button disabled>{simulation.viewOnly?simulation.cta:"提交作业"}</button>
  </article></main>;
  if ((task.guidance??task.rubric)) return <AssessedPreview blocked={!simulation.canStart} runBlocked={runBlocked} submitBlocked={submitBlocked} key={release??"draft"} task={task} close={close} initialRelease={fromQueue?initialRelease:undefined}
   edition={version}/>
  return <main className="cw-page cw-task-page">
    <TaskScreen preview task={task} context={task.courseTitle + " · " + label}
      tools={<>{version}
      <label>模拟进度 <select disabled={submitBlocked} value={state} onChange={e=>{simulate(e.target.value);show("")}}>{(task.cases.length ? ["未运行","缺一个案例","全部已运行","已提交"] : ["未运行","已提交"]).map(x=><option key={x} disabled={runBlocked && x!=="未运行" && x!=="已提交"}>{x}</option>)}</select></label>
      <button onClick={close}>{fromQueue?"返回班级提交":"返回课程"}</button></>}
      receipt={state==="已提交" && <><p><strong>待评价</strong> · 工作流作品</p>{!!task.cases.length && <button onClick={()=>show(task.cases[0].id)}>查看示例作品</button>}</>}
      work={state!=="已提交" && <><CaseProgress preview disabled={runBlocked} missingInputs={simulation.missingInputs} task={task} counts={counts} open={id=>show(id)}/>{!!task.cases.length && <h3>{(task.guidance??task.rubric)?"本版已运行":"本机练习"} · {counts.reduce((a,b)=>a+b,0)} 次</h3>}{task.cases.map((c,i)=>counts[i]>0&&<button key={c.id} onClick={()=>show(c.id)}>{c.name} · 示例运行</button>)}</>}
      footer={<TaskFooter task={task} counts={counts} submitted={state==="已提交"} status={state==="已提交" ? "待评价" : undefined}/>} />
    {selectedCase&&<dialog ref={dialog} aria-label="示例工作流" onCancel={()=>show("")} className="cw-card cw-example-dialog"><header><h2>示例作品 · {selectedCase.name}</h2><button onClick={()=>show("")}>关闭示例</button></header>
      <p>教师预览 · 仅查看题面输入和起步工作流设计</p>
      <CaseInput input={selectedCase.input} schema={task.inputSchema ?? starter?.root.definition.inputSchema}/>
      {starter&&<FrozenRunViewer key={selectedCase.id} example context={task.title+" · "+selectedCase.name} run={{caseId:selectedCase.id,runId:"preview",startedAt:"",finishedAt:"",input:selectedCase.input,output:null,steps:[],document:starter.root,references:starter.children.map(c=>c.definition)}}/>}
      {problem&&<p role="alert">{problem}</p>}</dialog>}
  </main>;
}
