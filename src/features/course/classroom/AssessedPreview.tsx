import { useState, type ReactNode } from "react";
import { AssessedBody, type ResultRow } from "./AssessedBody";
import { Modal, valueSummary } from "./RatingStudio";
import type { PracticeTask } from "./model";

// Keep all preview activity in component state. Never launch a workflow or send answers to a model.
export function AssessedPreview({
  task,
  blocked=false, runBlocked=false, submitBlocked=false,
  close,
  edition,
  initialRelease,
}: {
  blocked?:boolean; runBlocked?:boolean; submitBlocked?:boolean;
  task: PracticeTask;
  close(): void;
  edition: ReactNode;
  initialRelease?: number;
}) {
  const [done,setDone]=useState<string[]>([]);
  const [state,setState]=useState("未运行");
  const [detail,show]=useState<string>();
  function preset(name:string){
    setState(name);
    setDone(task.cases.slice(0,name==="未运行"?0:name==="缺一个案例"?-1:undefined).map(c=>c.id));
  }
  const rows:ResultRow[]=done.map(id=>({caseId:id,runId:id,output:null,startedAt:"",finishedAt:""}));
  const submitted = state === "已提交";
  return (
    <main className="rf rf-task">
      <header className="rf-line">
        <div>
          <small>学生视角 · 仅演示，不会执行或提交</small>
          <h2>{task.title}</h2>
        </div>
        <div className="rf-row">
          {edition}
          <label>
            模拟进度{" "}
            <select disabled={blocked || submitBlocked} value={state} onChange={(e) => preset(e.target.value)}>
              {(task.cases.length ? [
                "未运行",
                "缺一个案例",
                "已运行",
                "已提交",
              ]:["未运行","已提交"]).map((k) => (
                <option key={k} disabled={runBlocked && k!=="未运行" && k!=="已提交"}>{k}</option>
              ))}
            </select>
          </label>
          <button onClick={close}>
            {initialRelease ? "返回班级提交" : "返回课程"}
          </button>
        </div>
      </header>
      <div className="rf-scroll">
        <div className="rf-content">
          {submitted && (
            <div className="rf-call">示例提交已冻结，等待教师验收。</div>
          )}
          <AssessedBody canRun={!runBlocked} task={task} recent={rows} blocked={submitted||blocked} hasWork
            preset={(task.guidance??task.rubric)?.source==="preset"}
            workName={task.starter?.root.definition.name??"示例工作流"}
            edit={()=>show("work")} onChoose={()=>show("work")} report={show}
            all={!!task.cases.length && <button disabled={submitted||blocked||runBlocked} onClick={()=>preset("已运行")}>运行全部案例</button>}
            run={c=>{const next=[...new Set([...done,c.id])];setDone(next);setState(next.length===task.cases.length?"已运行":"缺一个案例")}}/>
        </div>
      </div>
      <footer className="rf-line"><small>{task.cases.length ? <>示例进度 · {done.length} / {task.cases.length} 个案例</> : "仅提交工作流定义，无需运行"}</small>
        <button className="rf-primary" disabled={submitted||blocked||submitBlocked} onClick={()=>preset("已提交")}>提交作业</button></footer>
      {detail&&<Modal title="学生视角预览" close={()=>show(undefined)}>
        <p>{detail==="work"?"学生可以选择或编辑个人作品。":valueSummary(task.cases.find(c=>c.id===detail)?.input,task.inputSchema)}</p>
        {!!task.cases.length && <p>预览不会实际运行。学生运行后可查看结果、执行过程和改进建议。</p>}
      </Modal>}
    </main>
  );
}
