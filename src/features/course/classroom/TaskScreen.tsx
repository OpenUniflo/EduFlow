import type { ReactNode } from "react";
import { Wrench } from "lucide-react";
import { ObjectShell, ObjectShellSection } from "@/shared/ui/ObjectShell";
import { TaskBrief } from "./PublishPanel";
import type { PracticeTask } from "./model";

export function TaskScreen({task, context, tools, work, receipt, footer, preview}: {
  task: PracticeTask; context: string; tools: ReactNode; work?: ReactNode; receipt?: ReactNode; footer?: ReactNode; preview?: boolean;
}) {
  return <ObjectShell size="immersive" className="cw-task-shell" title={task.title} kicker="动手任务" icon={<Wrench size={18}/>}
    context={context} badge={preview ? "教师只读预览" : undefined} tools={tools}
    inspectorTitle="任务与评估" inspector={<TaskBrief task={task} showDescription={false}/>}
    stage={<><ObjectShellSection title="任务说明"><p>{task.description}</p></ObjectShellSection>
      {receipt && <ObjectShellSection title="提交回执">{receipt}</ObjectShellSection>}
      {work && <ObjectShellSection title="我的提交草稿">{work}</ObjectShellSection>}</>}
    footer={footer} />;
}
export function CaseProgress({task, counts, open, disabled, preview, suppressPrimary}: {preview?:boolean; task: PracticeTask; counts: number[]; open?(id:string):void; disabled?:boolean; suppressPrimary?:boolean}) {
  if(task.rubric)return <><h3>{task.rubric.source==="preset"?"教师预设 · 个人副本":"学生自选兼容工作流"}</h3>
    <p>同一版工作流运行全部 {task.cases.length} 个案例，自动采用每例最近的运行。</p>
    <ul className="cw-list">{task.cases.map((c,i)=><li key={c.id}><span>{c.name} · {counts[i]?"已运行":"待运行"}</span><button disabled={!open||disabled} onClick={()=>open?.(c.id)}>预览此案例</button></li>)}</ul></>
  const next=task.cases.find((_,i)=>!counts[i])??task.cases[0];
  return <><p>统一测试输入 · {task.cases.map(c=>c.name).join("、")} · 至少提交 {task.minimumRuns} 次运行</p>
    {next&&!suppressPrimary&&<button className="cw-primary" disabled={!open||disabled} onClick={()=>open?.(next.id)}>{preview?"查看起步工作流":"打开工作流"}</button>}
    <h3>选入本次作业的运行</h3>
    <ul className="cw-list">{task.cases.map((c,i) => <li key={c.id}><span><strong>{c.name}</strong>
      {c.description && <small>{c.description}</small>}<small>{counts[i] ?? 0} 次已选</small></span><button disabled={!open || disabled} onClick={() => open?.(c.id)}>{preview?"预览此案例":"运行此案例"}</button></li>)}</ul></>;
}
export function TaskFooter({task, counts, status, submit, disabled, submitted}: { task: PracticeTask; counts:number[]; status?:string;
  submit?:()=>void; disabled?:boolean; submitted?:boolean }) {
  const covered=counts.filter(n=>n>0).length, total=counts.reduce((a,b)=>a+b,0);
  const missing=task.cases.filter((_,i)=>!counts[i]);
  return <div className="cw-submit-foot"><div><strong>{covered}/{task.cases.length} 个案例 · {total}/{task.minimumRuns} 次运行</strong>
    <small>{status || (missing.length ? "还需覆盖：" + missing.map(c=>c.name).join("、") : total < task.minimumRuns ? "还需选入运行" : "可以提交")}</small></div>
    <button className="cw-primary" disabled={disabled || !submit} onClick={submit}>{submitted ? "已提交" : "提交作业"}</button></div>;
}
