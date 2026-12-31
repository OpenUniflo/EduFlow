import {submissionSummary} from "../practice/resultPresentation";
import {learnerPracticeBrief} from "../practice/practiceModel";

import { resourceList } from "@/features/workflow/domain/v2/teachingPack";
import type { ReactNode } from "react";
import { BookOpen, ChevronDown, Pencil, Workflow } from "lucide-react";
import { valueSummary } from "./RatingStudio";
import { CaseInput } from "./PublishPanel";
import type { PracticeTask, PracticeCase, PracticeRun } from "./model";

export type ResultRow = Pick<
  PracticeRun,
  "caseId" | "output" | "runId" | "startedAt" | "finishedAt"
>;
export function AssessedBody({
  task,
  recent,
  blocked,
  canRun=true,
  preset,
  setup,
  hasWork,
  workName,
  onChoose,
  edit,
  all,
  stateFor,
  run,
  report,
  frozen,
}: {
  frozen?: { view(id?: string): void; runs: PracticeRun[] };
  task: PracticeTask;
  recent: ResultRow[];
  blocked: boolean;
  canRun?: boolean;
  preset: boolean;
  setup?:boolean;
  hasWork: boolean;
  workName: string;
  onChoose(): void;
  edit(): void;
  all: ReactNode;
  stateFor?:(c:PracticeCase)=>string|undefined;
  run(c: PracticeCase): void;
  report(id: string): void;
}) {
  const resources = preset && task.starter ? resourceList(task.starter) : [];
  return (
    <>
      <TaskInstructions task={task}/>
      <article className="rf-card rf-feature">
        <div className="rf-line">
          <div>
            <small>
              我的工作流 ·{" "}
              {frozen
                ? "已提交版本 · 只读"
                : preset
                  ? "教师预设的个人副本"
                  : "学生自选"}
            </small>
            <h3>
              <Workflow />
              {workName}
            </h3>
          </div>
          {frozen ? (
            <button className="rf-link" onClick={() => frozen.view()}>
              查看画布
            </button>
          ) : (
            <button
              className={hasWork ? "rf-link" : "rf-primary"}
              disabled={blocked}
              onClick={() => onChoose()}
            >
              {hasWork ? "更换工作流" : "选择工作流"}
            </button>
          )}
        </div>
        {!frozen && setup && resources.length > 0 && (
          <p>运行前请配置自己的资源　{resources.join("、")}</p>
        )}
        {!frozen && (
          <div className="rf-line">
            {!!task.cases.length && <small>本版已运行 {recent.length} / {task.cases.length} 个案例</small>}
            <div className="rf-row">
              <button
                disabled={blocked || !hasWork}
                onClick={() => void edit()}
              >
                <Pencil />
                编辑工作流
              </button>
              {all}
            </div>
          </div>
        )}
      </article>
      {!!task.cases.length && <section className="rf-card">
        <div className="rf-line">
          <h3>
            测试案例 <small>共 {task.cases.length} 组输入</small>
          </h3>
        </div>
        <div className="rf-table">
          <div className="rf-student cap">
            <span>案例输入</span>
            <span>运行状态</span><span>运行耗时</span>
            <span>操作</span>
          </div>
          {task.cases.map((c) => {
            const a = recent.find((x) => x.caseId === c.id);
            const record = frozen?.runs.find((x) => x.caseId === c.id);
            const state=stateFor?.(c);
            const duration=a ? Date.parse(a.finishedAt)-Date.parse(a.startedAt) : NaN;
            return (
              <div className="rf-student" key={c.id}>
                <div>
                  <b>{c.name}</b>
                  {record ? (
                    <CaseInput
                      example={c.input}
                      input={record.input}
                      schema={task.inputSchema}
                    />
                  ) : (
                    <p>{valueSummary(c.input, task.inputSchema)}</p>
                  )}
                </div>
                <span>{state??(a?"运行成功":frozen?"未随本次提交":"未运行")}</span>
                <span>{!state&&duration>=0?(duration/1000).toFixed(2)+" 秒":"—"}</span>
                <div className="rf-row">
                  {frozen ? (
                    <button
                      disabled={!record}
                      onClick={() => frozen.view(record?.runId)}
                    >
                      查看结果
                    </button>
                  ) : (
                    <>
                      {a && (
                        <button
                          className="rf-link"
                          onClick={() => report(a.runId)}
                        >
                          {state?"上次结果":"查看结果"}
                        </button>
                      )}
                      <button
                        disabled={blocked || !hasWork || !canRun}
                        onClick={() => run(c)}
                      >
                        {a ? "重跑" : "试跑"}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>}
      <TaskCriteria task={task}/>
    </>
  );
}

function TaskInstructions({task}:{task:PracticeTask}) {
  const brief=learnerPracticeBrief(task);
  return (
      <section className="rf-card">
        <h3>任务说明</h3>
        <p>{brief.description}</p>
        <p>{submissionSummary(task)}</p>
        {brief.expectedOutput&&<><h4>预期输出</h4><p>{brief.expectedOutput}</p></>}
        {brief.requirements.map((x) => (
          <p key={x}>{x}</p>
        ))}
        {(task.resource || task.materials.length > 0) && (
          <details>
            <summary>
              <BookOpen />
              参考资料
              <ChevronDown />
            </summary>
            <p>{task.resource}</p>
            {task.materials.map((m, i) => (
              <div key={i}>
                <h4>{m.title}</h4>
                <p>{m.content}</p>
              </div>
            ))}
          </details>
        )}
      </section>
  );
}
function TaskCriteria({task}:{task:PracticeTask}) {
  const {criteria}=learnerPracticeBrief(task);
  return criteria.length ? <section className="rf-card">
    <h3>验收标准</h3>
    <ul>{criteria.map((criterion,i)=><li key={i}>{criterion}</li>)}</ul>
  </section> : null;
}

export function PublicTaskContent({task}:{task:PracticeTask}) {
  return <>
    <TaskInstructions task={task}/>
    <section className="rf-card">
      <h3>测试案例 · {task.cases.length} 组</h3>
      <small>教师提供的案例与要求，仅供回顾。</small>
      {task.cases.map(item=><details key={item.id}>
        <summary>{item.name}<ChevronDown/></summary>
        {item.description && <p>{item.description}</p>}
        <p>{valueSummary(item.input,task.inputSchema)}</p>
      </details>)}
    </section>
    <TaskCriteria task={task}/>
  </>;
}
