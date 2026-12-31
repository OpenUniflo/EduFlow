import { LinkedWorkDetails } from "../practice/LinkedWorkDetails";
import {SelectedResults} from "../practice/SelectedResults";
import {ReviewQueueControls} from "../review/ReviewControls";
import {filterReviews,reviewScope,reviewScopeSearch,reviewStatusLabel} from "../review/reviewQueue";
import {PlatformReviews} from "../review/PlatformReviews";
import {IssuedTaskPreview} from "./TeacherTaskPreview";
import { CaseInput, TaskBrief } from "./PublishPanel";
import { useState, useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { teacherSubmissionUrl } from "./receiptLinks";
import { ChevronLeft } from "lucide-react";
import { statusText, useClassData } from "./client";
import { type ClassSubmission as Submission, type ClassReview } from "./SubmittedWorkflow";
import { RunSummary } from "./FrozenRunViewer";
import {
  sameInput,
  type PracticeGroup,
  type PracticeRow,
  type PracticeRun,
  type PracticeTask,
} from "./model";
import "./classroom.css";

function Notice({ error }: { error?: string }) {
  return <p role={error ? "alert" : "status"}>{error ?? "正在读取…"}</p>;
}
export function SubmissionsPage({owner}:{owner:string}) {
  const [query, setQuery] = useSearchParams();
  const scope=reviewScope(query);
  const scopes={class:"班级作业",platform:"平台作业",invited:"受邀评审"} as const;
  function scopeUrl(target:keyof typeof scopes){
    return {pathname:"/teaching/submissions",search:reviewScopeSearch(query,target)};
  }
  const [preview, setPreview] = useState<{ taskId:string;version:number;roundId:string }>();
  const { data, error } = useClassData<{ groups: PracticeGroup[] }>(
    "groups",{},0,scope==="class",owner,
  );
  const groups = data?.groups.filter(
    (g) =>
      (!query.has("course") || g.courseId === query.get("course")) &&
      (!query.has("task") || g.taskId === query.get("task")),
  );
  const group=query.has("group")
    ? groups?.find(g=>g.id===query.get("group") || g.roundId===query.get("group"))
    : (query.has("pending")?groups?.find(g=>g.pending):undefined)??groups?.[0];
  function chooseGroup(id:string){
    const next=new URLSearchParams(query);next.set("group",id);next.delete("version");next.delete("pick");next.delete("receipt");setQuery(next);
  }
  const inCourse=groups?.filter(g=>g.courseId===group?.courseId)??[];
  // The selected round keeps its own brief. Other tasks open their first listed round.
  const byTask=new Map<string,PracticeGroup>();
  for(const candidate of inCourse){
    if(candidate.classId===group?.classId && (candidate===group || !byTask.has(candidate.taskId)))
      byTask.set(candidate.taskId,candidate);
  }

  if (preview && group && preview.roundId===(group.roundId??"") && preview.taskId===group.taskId)
    return <IssuedTaskPreview key={JSON.stringify([owner,group.courseId,group.taskId,preview.roundId,preview.version])} owner={owner} course={group.courseId} task={group.taskId}
      roundId={preview.roundId} revision={preview.version} close={()=>setPreview(undefined)} />;
  return (
    <main className="cw-page cw-roster">
      <Link className="cw-back" to={query.get("course") ? "/teaching/courses/"+query.get("course")+"?"+new URLSearchParams({task:query.get("task") ?? "",node:query.get("node") ?? ""}) : "/teaching"}>
        <ChevronLeft size={16} />
        {query.get("course") ? "返回课程" : "教学管理"}
      </Link>
      <nav className="ef-ui-seg" aria-label="批阅范围">
        {(Object.keys(scopes) as Array<keyof typeof scopes>).map(target=>
          <Link key={target} className="ef-ui-seg-option" aria-current={scope===target?"page":undefined} to={scopeUrl(target)}>
            <span className="ef-ui-seg-label">{scopes[target]}</span>
          </Link>)}
      </nav>
      {scope!=="class"?<PlatformReviews owner={owner}/>:<>
      <header className="cw-roster-head"><div>{group && <small>{group.courseTitle} / 班级提交</small>}<h1>{group ? group.taskTitle + " · 作业汇总" : "班级提交"}</h1></div>
       {group && <label>班级与发布轮次<select aria-label="发布轮次" value={group.id} onChange={e=>chooseGroup(e.target.value)}>{inCourse.filter(g=>g.taskId===group.taskId).map(g=><option key={g.id} value={g.id}>{g.className} · 第 {g.roundNumber} 轮 · v{g.revision}</option>)}</select></label>}
      </header>
      {!groups ? (
        <Notice error={error} />
      ) : !group ? (
        <section className="cw-card">
          {query.has("group")?<p role="alert">指定班级或轮次不存在，或已失去管理权限。</p>:<>
            <h2>还没有已发布的任务</h2><p>向班级发布课程后，这里会显示每位学生的提交情况。</p>
          </>}
        </section>
      ) : (
        <>
          {groups.length > 1 && !query.has("task") && <details className="cw-other-filters"><summary>切换课程或任务</summary><div className="cw-roster-filters">
            {([["课程",groups,g=>g.courseId,g=>g.courseTitle],["班级",inCourse,g=>g.classId,g=>g.className],["任务",[...byTask.values()],g=>g.taskId,g=>g.taskTitle]] as [string,PracticeGroup[],(g:PracticeGroup)=>string,(g:PracticeGroup)=>string][]).map(([name,options,id,label])=>
              <label key={name}>{name}<select aria-label={name} value={id(group)} onChange={e=>chooseGroup(options.find(g=>id(g)===e.target.value)!.id)}>{[...new Map(options.map(g=>[id(g),label(g)])).entries()].map(([key,title])=><option key={key} value={key}>{title}</option>)}</select></label>)}
            </div></details>}
          <Roster key={owner+group.id} group={group} onPreview={(task, version) => setPreview({taskId:task.id,version,roundId:group.roundId??""})} />
        </>
      )}</>}
    </main>
  );
}
function Roster({ group, onPreview }: { group: PracticeGroup; onPreview(task: PracticeTask, version: number): void }) {
  const [query, setQuery] = useSearchParams();
  const { data, error } = useClassData<{
    requirements: Record<string, PracticeTask>;
    rows: PracticeRow[];
    task: PracticeTask;
  }>("roster", {
    id: group.id,
  });
  const pickParam = query.get("pick") ?? "";
  const [picks,setPicks] = useState(()=>pickParam.split(",").filter(Boolean));
  useEffect(()=>setPicks(pickParam.split(",").filter(Boolean)),[pickParam]);
  function select(ids:string[]) {
    const next = new URLSearchParams(query);
    setPicks(ids);
    if (ids.length) next.set("pick", ids.join(",")); else next.delete("pick");
    setQuery(next, {replace:true});
  }
  const version = query.get("version") ?? "";
  if (!data) return <Notice error={error} />;
  const versions = [...new Set(data.rows.map((r) => r.version))].sort(
    (a, b) => b - a,
  );
  const queue=filterReviews(data.rows.flatMap(row=>{
    const item=(submission:PracticeRow["latest"]|NonNullable<PracticeRow["versions"]>[number])=>({
      row:{...row,latest:submission},id:submission?.id??"",status:submission?.status??"none",
      review:submission?.review,revision:row.version,
    });
    return [item(row.latest),...(row.versions??[]).map(item)];
  }),query);
  const visible=queue.visible.map(item=>item.row);
  const selected = picks.filter(id=>visible.some(row=>row.latest?.id===id)).slice(0,2);
  const url =
    "/teaching/compare?" +
    new URLSearchParams({
      ...Object.fromEntries(query),
      left: selected[0] ?? "",
      right: selected[1] ?? "",
      group: group.id,
    });
  return (
    <><section className="cw-card">
      <header><h2>学生提交</h2>
        {selected.length === 2 ? (
          <Link className="cw-primary" to={url}>
            对比两份提交
          </Link>
        ) : (
          <button disabled title="选择两位已提交的学生">对比所选提交（{selected.length}/2）</button>
        )}
      </header>

      <ReviewQueueControls queue={queue} includeMissing>
      {versions.length > 1 && (
        <label>
          筛选任务版本
          <select
            aria-label="筛选任务版本"
            value={version}
            onChange={(e) => {
              const next=new URLSearchParams(query); next.set("version",e.target.value); next.delete("pick"); next.delete("receipt"); setPicks([]); setQuery(next,{replace:true});
            }}
          >
            <option value="">全部版本</option>
            {versions.map((v) => (
              <option key={v} value={v}>
                v{v}
              </option>
            ))}
          </select>
        </label>
      )}
      </ReviewQueueControls>
      {(version ? [Number(version)] : versions.length ? versions : [group.revision]).map(v => <details key={v}>
        <summary>查看任务要求 · v{v}</summary>
        {data.requirements[v] ? <><TaskBrief task={data.requirements[v]} /><button onClick={()=>onPreview(data.requirements[v], v)}>预览该版学生任务</button></> : <p>未找到这一版题面。</p>}
      </details>)}
      <div className="cw-table ct-submissions">
        <table>
          <thead>
            <tr>
              {[
                "对比",
                "学生",
                "状态",
                "提交作品",
                "任务版本",
              ].map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible
              .map((r) => {
                const s = r.latest;
                return (
                  <tr key={s?.id??r.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={"选择" + r.student}
                        disabled={
                          !s ||
                          (selected.length === 2 && !selected.includes(s.id))
                        }
                        checked={!!s && selected.includes(s.id)}
                        onChange={() =>
                          s &&
                          select(
                            selected.includes(s.id)
                              ? selected.filter((id) => id !== s.id)
                              : [...selected, s.id],
                          )
                        }
                      />
                    </td>
                    <th scope="row">
                      {s ? (
                        <Link
                          to={teacherSubmissionUrl(s.id, s.work, new URLSearchParams({...Object.fromEntries(query), group:group.id}))}
                          state={{fromClassSubmission:true}}
                        >
                          {r.student} ›
                        </Link>
                      ) : (
                        r.student
                      )}
                    {s?.review?.readOnlyReason && <small>{s.review.readOnlyReason}</small>}
                    {s && <small className="cw-mobile-usage">{data.requirements[r.version]?.mode==="instruction" ? "文字或链接" : s.work?.revision?"作品 v"+s.work.revision:"历史提交"}</small>}
                    </th>
                    <td><span className="ct-stage" data-state={s?.status}>{reviewStatusLabel(s?.status,s?.review,statusText(s?.status, r.started))}</span></td>
                    <td>{s ? data.requirements[r.version]?.mode==="instruction" ? "文字或链接" : s.work?.revision?"作品 v"+s.work.revision:"历史提交" : "—"}</td>
                    <td>v{r.version}</td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
    </section></>
  );
}
export function ComparePage() {
  const [query, setQuery] = useSearchParams(),
    group = query.get("group") ?? "";
  const left = useClassData<ClassReview>("submission", {
      id: query.get("left") ?? "",
    }),
    right = useClassData<ClassReview>("submission", {
      id: query.get("right") ?? "",
    });
  const scope=useClassData<{groups:PracticeGroup[]}>("groups",{},0,query.has("group"));
  const caseId = query.get("case");
  const rosterQuery = new URLSearchParams(query);
  for(const key of ["left","right","case","run"]) rosterQuery.delete(key);
  const back="/teaching/submissions?"+rosterQuery;
  const a = left.data && !("audit" in left.data) ? left.data : undefined,
    b = right.data && !("audit" in right.data) ? right.data : undefined;
  if ((left.data && "audit" in left.data)||(right.data && "audit" in right.data))
    return <main className="cw-page"><Link to={back}>返回班级提交</Link><p>提交已撤回，无法对比。</p></main>;
  if(query.has("group") && !scope.data)return <Notice error={scope.error}/>;
  const comparable =
    a &&
    b &&
    (!query.has("group") || scope.data?.groups.some(g=>(g.id===group || g.roundId===group) && g.roundId===a.roundId)) &&
    (!query.has("course") || a.task.courseId===query.get("course")) &&
    (!query.has("task") || a.task.id===query.get("task")) &&
    a.roundId === b.roundId &&
    a.studentId !== b.studentId &&
    a.task.id === b.task.id &&
    a.task.courseId === b.task.courseId;
  const samples = comparable
      ? a.task.cases.filter((c) =>
          b.task.cases.some(other=>other.id===c.id && sameInput(other.input,c.input)) && [a, b].every((s) =>
            s.submission.runs.some(
              (r) => r.caseId === c.id && sameInput(r.input, c.input),
            ),
          ),
        )
      : [];
  const sample=caseId===null?samples[0]:samples.find(c=>c.id===caseId);
  return (
    <main className="cw-page">
      <Link className="cw-back" to={back}>
        <ChevronLeft size={16} />
        班级提交
      </Link>
      <h1>对比学生提交</h1>
      {!a || !b ? (
        <Notice error={left.error || right.error} />
      ) : !comparable || (caseId!==null && !sample) ? (
        <p role="alert">指定轮次、回执或测试案例不可对比。</p>
      ) : (a.submission.response || b.submission.response || a.submission.artifact || b.submission.artifact || a.submission.selectedResults || b.submission.selectedResults) ? (
        <section className="cw-card"><h2>作品对比</h2>{[a,b].map(item=>{
          const doc=item.submission.artifact?.pack.root ?? item.submission.runs[0]?.document;
          return <article key={item.submission.id}><h3>{item.student} · 题面 v{item.revision}</h3>
            {item.submission.selectedResults ? <SelectedResults receipt={item.submission.selectedResults}/> : item.submission.response ? <><p className="cw-answer-text">{item.submission.response.text}</p><LinkedWorkDetails work={item.submission.response.linkedWork}/></>
              : doc && <p>{doc.definition.name} · {doc.definition.nodes.map(n=>n.label).join(" → ")}</p>}
            <Link to={teacherSubmissionUrl(item.submission.id,undefined,query)}>查看提交作品</Link>
          </article>
        })}</section>
      ) : sample ? (
        <>
          <label className="cw-select">
            统一测试输入
            <select
              aria-label="统一测试输入"
              value={sample.id}
              onChange={(e) => {
                const next = new URLSearchParams(query);
                next.set("case", e.target.value);
                setQuery(next, { replace: true });
              }}
            >
              {samples.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <details className="cw-card">
            <summary>查看共同输入</summary>
            <CaseInput input={sample.input} schema={a.task.inputSchema ?? a.task.starter?.root.definition.inputSchema}/>
          </details>
          {a.revision !== b.revision && (
            <p>
              两份提交的任务版本不同（v{a.revision} / v{b.revision}
              ），请分别核对任务要求。
            </p>
          )}
          <div className="cw-grid">
            {[a, b].map((s) => (
              <CompareColumn
                key={s.submission.id + sample.id}
                entry={s}
                runs={s.submission.runs.filter(
                  (r) =>
                    r.caseId === sample.id && sameInput(r.input, sample.input),
                )}
                comparison={query.toString()}
              />
            ))}
          </div>
        </>
      ) : (
        <p className="cw-card">两份提交没有使用相同的测试输入。</p>
      )}
    </main>
  );
}
function CompareColumn({
  entry,
  runs,
  comparison,
}: {
  entry: Submission;
  runs: PracticeRun[];
  comparison: string;
}) {
  const [index, choose] = useState(0);
  const detailQuery = new URLSearchParams(comparison);
  return (
    <article className="cw-card">
      <header>
        <h2>{entry.student}</h2>
        <Link
          to={teacherSubmissionUrl(entry.submission.id, {workflowId:runs[index].document.definition.workflowId,runId:runs[index].runId}, detailQuery)}
          state={{fromClassSubmission:true}}
        >
          打开工作流 ›
        </Link>
      </header>
      {runs.length > 1 && (
        <label>
          对比的运行
          <select
            value={index}
            onChange={(e) => choose(Number(e.target.value))}
          >
            {runs.map((r, i) => (
              <option key={r.runId} value={i}>
                运行 {i + 1}
              </option>
            ))}
          </select>
        </label>
      )}
      <RunSummary run={runs[index]} source="提交快照" review={<>
      <h3>教师反馈</h3>
      <p>
        {entry.submission.withdrawn_at ? "已撤回" : statusText(entry.submission.status)} {entry.submission.feedback}
      </p>
      </>}/>
    </article>
  );
}
