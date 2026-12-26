import { AssessedPreview } from "./AssessedPreview";
import { CaseInput, TaskBrief } from "./PublishPanel";
import { useEffect, useRef, useState } from "react";
import { FrozenRunViewer } from "./FrozenRunViewer";
import { templateDocuments } from "@/features/workflow/domain/v2/templateResources";
import { workflowApiV2 } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import { classRequest,useClassData } from "./client";
import { CaseProgress, TaskFooter, TaskScreen } from "./TaskScreen";
import type { PracticeTask } from "./model";

export function TeacherTaskPreview({draft,close,initialRelease,initialClassId,frozen,simulation}: {simulation?:ReturnType<ReturnType<typeof import("./courseSimulation").simulateCourse>["eligibility"]>;draft:PracticeTask; close():void;initialRelease?:number;initialClassId?:string;frozen?:{id:string;className:string}}) {
  const [edition, setEdition] = useState<string|undefined>(), [state, simulate] = useState("未运行");
  const saved=useClassData<{editions:{id:string; classId:string; className:string; revision:number; task:PracticeTask}[]}>("task-editions",{course:draft.courseId,task:draft.id},0,!frozen&&!simulation);
  const selected=saved.data?.editions.find(e=>edition===undefined ? e.revision===initialRelease && e.classId===initialClassId : e.id===edition);
  const release=frozen?.id ?? selected?.id;
  const submitBlocked=!!simulation && !simulation.canPrepareSubmit;
  const runBlocked=!!simulation && !simulation.canRun;
  const version = simulation && <small role="status">{frozen?frozen.className+" · v"+initialRelease:"当前范围"} · 只读模拟 · {simulation.reason||simulation.cta}
    {!!simulation.missingInputs.length && <>{draft.mode==="instruction"?" · 提交前需选用成果 ":" · 运行前需选用成果 "}{simulation.inputReasons.join("、")}
      {draft.submissionMode==="definition"&&!simulation.missingSubmissionInputs.length&&" · 仅交定义无需案例输入"}</>}</small>;
  const task = selected?.task ?? draft;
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
    <p>{task.courseTitle} · {selected?.className ?? frozen?.className} · 只读预览 {initialRelease && "v"+initialRelease}</p>
    {version}<h1>{task.title}</h1><section className="cw-card"><TaskBrief task={task}/></section>
    <h2>我的回答</h2>
    <label>文字说明<textarea disabled rows={5}/></label>
    <label>作品链接（可选）<input disabled type="url" placeholder="https://"/></label>
    <button disabled>{simulation?.viewOnly?simulation.cta:"提交作业"}</button>
  </article></main>;
  if ((task.guidance??task.rubric)) return <AssessedPreview blocked={!!simulation && !simulation.canStart} runBlocked={runBlocked} submitBlocked={submitBlocked} key={release??"draft"} task={task} close={close} initialRelease={frozen ? undefined : initialRelease}
   edition={version || <><label>题面版本 <select value={release??""} onChange={e=>{setEdition(e.target.value);show("")}}>{!initialRelease&&<option value="">当前草稿</option>}{saved.data?.editions.map(v=><option key={v.id} value={v.id}>{v.className} · v{v.revision}</option>)}</select></label>
    {saved.error&&<small role="alert">{saved.error}</small>}</>}/>
  return <main className="cw-page cw-task-page">
    <TaskScreen preview task={task} context={task.courseTitle + " · " + (frozen ? frozen.className+" · v"+initialRelease : selected ? selected.className+" · v"+selected.revision : "当前草稿")}
      tools={<>{version || <label>题面版本 <select value={release??""} onChange={e=>{setEdition(e.target.value);show("")}}>{!initialRelease&&<option value="">当前草稿</option>}{saved.data?.editions.map(v=><option key={v.id} value={v.id}>{v.className} · v{v.revision}</option>)}</select></label>}
      <label>模拟进度 <select disabled={submitBlocked} value={state} onChange={e=>{simulate(e.target.value);show("")}}>{(task.cases.length ? ["未运行","缺一个案例","全部已运行","已提交"] : ["未运行","已提交"]).map(x=><option key={x} disabled={runBlocked && x!=="未运行" && x!=="已提交"}>{x}</option>)}</select></label>
      <button onClick={close}>{initialRelease&&!frozen?"返回班级提交":"返回课程"}</button></>}
      receipt={state==="已提交" && <><p><strong>待评价</strong> · 工作流作品</p>{!!task.cases.length && <button onClick={()=>show(task.cases[0].id)}>查看示例作品</button>}</>}
      work={state!=="已提交" && <><CaseProgress preview disabled={runBlocked} missingInputs={simulation?.missingInputs} task={task} counts={counts} open={id=>show(id)}/>{!!task.cases.length && <h3>{(task.guidance??task.rubric)?"本版已运行":"本机练习"} · {counts.reduce((a,b)=>a+b,0)} 次</h3>}{task.cases.map((c,i)=>counts[i]>0&&<button key={c.id} onClick={()=>show(c.id)}>{c.name} · 示例运行</button>)}</>}
      footer={<TaskFooter task={task} counts={counts} submitted={state==="已提交"} status={state==="已提交" ? "待评价" : undefined}/>} />
    {selectedCase&&<dialog ref={dialog} aria-label="示例工作流" onCancel={()=>show("")} className="cw-card cw-example-dialog"><header><h2>示例作品 · {selectedCase.name}</h2><button onClick={()=>show("")}>关闭示例</button></header>
      <p>教师预览 · 仅查看题面输入和起步工作流设计</p>
      <CaseInput input={selectedCase.input} schema={task.inputSchema ?? starter?.root.definition.inputSchema}/>
      {starter&&<FrozenRunViewer key={selectedCase.id} example context={task.title+" · "+selectedCase.name} run={{caseId:selectedCase.id,runId:"preview",startedAt:"",finishedAt:"",input:selectedCase.input,output:null,steps:[],document:starter.root,references:starter.children.map(c=>c.definition)}}/>}
      {problem&&<p role="alert">{problem}</p>}</dialog>}
    {saved.error && <p role="alert">{saved.error}</p>}
  </main>;
}
