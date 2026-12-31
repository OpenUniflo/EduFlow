import {submissionSummary} from "../practice/resultPresentation";
import { practiceLabel } from "./labels";
import type { ReactNode } from "react";
import { Wrench } from "lucide-react";
import { ObjectShell, ObjectShellSection } from "@/shared/ui/ObjectShell";
import { TaskBrief } from "./PublishPanel";
import type { PracticeTask } from "./model";

export function TaskScreen({task, context, tools, work, receipt, footer, preview, showSubmission=true, sources}: {
  task: PracticeTask; context: string; tools: ReactNode; work?: ReactNode; receipt?: ReactNode; footer?: ReactNode; preview?: boolean; showSubmission?:boolean; sources?:readonly {id:string;title:string}[];
}) {
  return <ObjectShell size="immersive" className="cw-task-shell" title={task.title} kicker={practiceLabel} icon={<Wrench size={18}/>}
    context={context} badge={preview ? "教师只读预览" : undefined} tools={tools}
    inspectorTitle="任务与评估" inspector={<TaskBrief task={task} showDescription={false} showSubmission={showSubmission} sources={sources}/>}
    stage={<><ObjectShellSection title="任务说明"><p>{task.description}</p></ObjectShellSection>
      {receipt && <ObjectShellSection title="提交回执">{receipt}</ObjectShellSection>}
      {work && <ObjectShellSection title="我的提交草稿">{work}</ObjectShellSection>}</>}
    footer={footer} />;
}
export function CaseProgress({task, counts, open, disabled, preview, simulateRun, suppressPrimary, missingInputs=[]}: {simulateRun?(id:string):void; missingInputs?:readonly string[]; preview?:boolean; task: PracticeTask; counts: number[]; open?(id:string):void; disabled?:boolean; suppressPrimary?:boolean}) {
  if(!task.cases.length)return <p>{submissionSummary(task)}</p>;
  if((task.guidance??task.rubric))return <><h3>{(task.guidance??task.rubric)?.source==="preset"?"教师预设 · 个人副本":"学生自选兼容工作流"}</h3>
    <p>共 {task.cases.length} 个练习案例，{submissionSummary(task)}</p>
    <ul className="cw-list">{task.cases.map((c,i)=><li key={c.id}><span>{c.name} · {counts[i]?"已运行":"待运行"}</span><button disabled={!open||disabled} onClick={()=>open?.(c.id)}>预览此案例</button></li>)}</ul></>
  const next=task.cases.find((_,i)=>!counts[i])??task.cases[0];
  return <><p>统一测试输入 · {task.cases.map(c=>c.name).join("、")} · {submissionSummary(task)}</p>
    {next&&!suppressPrimary&&<button className="cw-primary" disabled={!open||disabled} onClick={()=>open?.(next.id)}>{preview?"查看起步工作流":"打开工作流"}</button>}
    <h3>{preview?"模拟练习":"本机练习"}</h3>
    {missingInputs.length>0 && <p role="status">运行前，请先为 {missingInputs.join("、")} 选用上游成果。</p>}
    <ul className="cw-list">{task.cases.map((c,i) => <li key={c.id}><span><strong>{c.name}</strong>
      {c.description && <small>{c.description}</small>}<small>{preview?"模拟 ":""}{counts[i] ?? 0} 次练习</small></span><button disabled={!open || disabled || missingInputs.length>0} onClick={() => open?.(c.id)}>{preview?"预览此案例":"运行此案例"}</button>
        {preview && <button disabled={!simulateRun || disabled} onClick={()=>simulateRun?.(c.id)}>模拟运行</button>}</li>)}</ul></>;
}
export function TaskFooter({task, counts, status, submit, disabled, submitted, preview}: { preview?:boolean; task: PracticeTask; counts:number[]; status?:string;
  submit?:()=>void; disabled?:boolean; submitted?:boolean }) {
  const covered=counts.filter(n=>n>0).length, total=counts.reduce((a,b)=>a+b,0);
  return <div className="cw-submit-foot"><div><strong>{task.cases.length ? <>{preview?"只读模拟":"本机练习"} · {covered}/{task.cases.length} 个案例 · {total} 次运行</> : "工作流定义"}</strong>
    <small>{status || submissionSummary(task)}</small></div>
    <button className="cw-primary" disabled={disabled || !submit} onClick={submit}>{preview && "模拟"}{submitted ? "已提交" : "提交作业"}</button></div>;
}
