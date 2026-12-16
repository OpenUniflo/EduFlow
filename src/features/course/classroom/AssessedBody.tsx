import { resourceList } from "@/features/workflow/domain/v2/teachingPack";
import type { ReactNode } from "react";
import { BookOpen, ChevronDown, Pencil, Workflow } from "lucide-react";
import { valueSummary } from "./RatingStudio";
import { Grade, verdict } from "./ReviewReport";
import { ruleText, aggregate } from "./assessment";
import { CaseInput } from "./PublishPanel";
import type { PracticeTask, PracticeCase, PracticeRun } from "./model";

export type ResultRow = Pick<
  PracticeRun,
  "caseId" | "output" | "runId" | "selfReview"
>;
export function AssessedBody({
  task,
  recent,
  blocked,
  preset,
  setup,
  hasWork,
  workName,
  onChoose,
  edit,
  all,
  switchAuto,
  run,
  report,
  retry,
  frozen,
}: {
  frozen?: { view(id?: string): void; runs: PracticeRun[] };
  task: PracticeTask;
  recent: ResultRow[];
  blocked: boolean;
  preset: boolean;
  setup?:boolean;
  hasWork: boolean;
  workName: string;
  onChoose(): void;
  edit(): void;
  all: ReactNode;
  switchAuto: ReactNode;
  run(c: PracticeCase): void;
  report(id: string): void;
  retry(id: string): void;
}) {
  const resources = preset && task.starter ? resourceList(task.starter) : [];
  const r = task.rubric!;
  const grades = aggregate(
    r,
    recent.flatMap((a) => (a.selfReview ? [a.selfReview] : [])),
    task.cases.length,
  );
  const full = recent.length === task.cases.length;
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
        {!frozen && resources.length > 0 && (
          <p>{setup?"运行前请配置自己的资源":"工作流使用"}　{resources.join("、")}</p>
        )}
        {!frozen && (
          <div className="rf-line">
            <small>所有案例共用一份作品。调试和自评仅供自己参考，不影响提交。</small>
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
        <div className="rf-stats">
          {[
            ["本版已运行", recent.length + " / " + task.cases.length],
            ["已评平均分", grades.average ?? "—"],
            ["通过案例", grades.passedCount + " / " + task.cases.length],
            ["任务自评", full ? verdict(grades.passed) : "可选"],
          ].map(([n, v]) => (
            <div key={n}>
              <small>{n}</small>
              <strong>{v}</strong>
            </div>
          ))}
        </div>
      </article>
      <section className="rf-card">
        <div className="rf-line">
          <h3>
            测试案例 <small>共 {task.cases.length} 组输入</small>
          </h3>
          {switchAuto}
        </div>
        <div className="rf-table">
          <div className="rf-student cap">
            <span>案例输入</span>
            <span>输出摘要</span>
            <span>最近自评</span>
            <span>操作</span>
          </div>
          {task.cases.map((c) => {
            const a = recent.find((x) => x.caseId === c.id);
            const record = frozen?.runs.find((x) => x.caseId === c.id);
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
                <span className="rf-summary">
                  {a
                    ? valueSummary(a.output, task.outputSchema)
                    : frozen
                      ? "未随本次提交"
                      : "待运行"}
                </span>
                <div>{a ? <Grade run={a} /> : "—"}</div>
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
                          查看报告
                        </button>
                      )}
                      {a?.selfReview?.status === "pending" && (
                        <button
                          disabled={blocked}
                          onClick={() => retry(a.runId)}
                        >
                          重试评价
                        </button>
                      )}
                      <button
                        disabled={blocked || !hasWork}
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
      </section>
      <TaskCriteria task={task}/>
    </>
  );
}

function TaskInstructions({task}:{task:PracticeTask}) {
  return (
      <section className="rf-card">
        <h3>任务说明</h3>
        <p>{task.description}</p>
        <h4>输出要求</h4>
        <p>{task.expectedOutput}</p>
        {task.requirements.map((x) => (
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
  const r=task.rubric;
  if(!r)return task.acceptanceCriteria?.length ? <section className="rf-card">
    <h3>验收标准</h3>
    {task.acceptanceCriteria.map((criterion,i)=><p key={i}>{criterion}</p>)}
  </section> : null;
  return (
      <section className="rf-card">
        <h3>评分标准</h3>
        <p>{ruleText(r, task.cases.length)}</p>
        {r.criteria.map((c) => (
          <details key={c.id}>
            <summary>
              {c.name} · {c.max} 分 {c.min > 0 && " · 至少 " + c.min + " 分"}
              <ChevronDown />
            </summary>
            <p>{c.description}</p>
          </details>
        ))}
      </section>
  );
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
