import {useState,type ReactNode} from "react";
import {AssessedBody} from "./AssessedBody";
import {Modal,valueSummary} from "./RatingStudio";
import type {PracticeTask} from "./model";
import type {useSimulationWork} from "./SimulationWork";

// The same explicit scenario drives both workflow views. No runner or grade.
export function AssessedPreview({task,work,close,edition,initialRelease}:{
  work:ReturnType<typeof useSimulationWork>;
  task:PracticeTask;
  close():void;
  edition:ReactNode;
  initialRelease?:number;
}){
  const [detail,show]=useState<string>();
  const example=work.recent.find(row=>row.runId===detail);
  return <main className="rf rf-task">
    <header className="rf-line">
      <div><small>学生视角 · 仅演示，不会执行或提交</small><h2>{task.title}</h2></div>
      <div className="rf-row">
        {edition}
        <button onClick={close}>{initialRelease?"返回班级提交":"返回课程"}</button>
      </div>
    </header>
    <div className="rf-scroll">
      <div className="rf-content">
        {work.controls}
        <AssessedBody canRun={work.canRun} task={task} recent={work.recent} blocked={!work.mutable} hasWork={work.saved}
          preset={(task.guidance??task.rubric)?.source==="preset"} workName="示例工作流"
          edit={()=>show("work")} onChoose={()=>show("work")} report={show}
          stateFor={sample=>{
            const count=work.counts[task.cases.indexOf(sample)];
            return count?"模拟 "+count+" 次":undefined;
          }}
          all={!!task.cases.length && <button disabled={!work.canRun}
            onClick={()=>work.run(task.cases.map(c=>c.id))}>模拟运行全部案例</button>}
          run={c=>work.run([c.id])}/>
      </div>
    </div>
    <footer className="rf-line"><small>{task.cases.length ? <>模拟进度 · {work.recent.length} / {task.cases.length} 个案例</> : "无需运行"}</small>
      <button className="rf-primary" disabled={!work.canPrepare} onClick={work.prepare}>{work.submitted?"模拟已提交":"模拟提交作业"}</button></footer>
    {detail&&<Modal title="学生视角预览" close={()=>show(undefined)}>
      <p>{detail==="work"?"学生可以选择或编辑个人作品。":valueSummary(task.cases.find(c=>c.id===example?.caseId)?.input,task.inputSchema)}</p>
      {!!task.cases.length && <p>演示不产生运行结果。学生实际运行后可查看结果、执行过程和改进建议。</p>}
    </Modal>}
  </main>;
}
