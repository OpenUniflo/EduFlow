import {submissionSummary} from "../practice/resultPresentation";
import {usePracticePreview} from "./practicePreviewContext";
import {PreviewBadge} from "@/shared/ui/PreviewBadge";
import {candidates} from "../learningPoints/outputContract";
import {PracticeInputRequirements} from "./PracticeInputRequirements";
import {useAuthoringAccess} from "../authoring/AuthoringAccess";
import {CourseReadinessPanel} from "../authoring/CourseReadinessPanel";
import {learnerPracticeBrief} from "../practice/practiceModel";
import {completionLabel} from "@/shared/learning/assignmentCompletion";
import {releaseIssueMessage} from "../learningPoints/dependencies";
import { pointLabel, taskChoiceTitles } from "./labels";
import {newPointAudience,type ClassPointAudience} from "./courseRelease";
import {resourceList} from "@/features/workflow/domain/v2/teachingPack";
import {useActivationGuard} from "@/shared/ui/useActivationGuard";
import {refs,isValueSlot,isSlot,isLocalFileUsed,obj} from "@/features/workflow/domain/v2/files";
import {FileList} from "@/features/workflow/editor/v2/FileInput";
import { draftPracticeNotice, publicationGroups } from "./practicePresentation";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link } from "react-router-dom";
import { classRequest, useClassData } from "./client";
import "./taskRound.css";
import type { PracticeGroup, PracticeClass, PracticeTask, TaskExclusion } from "./model";
export function CaseInput({input,schema,example}:{example?:unknown;input:PracticeTask["cases"][number]["input"];schema?:PracticeTask["inputSchema"]}) {
  if (!input || Array.isArray(input) || typeof input!=="object") return <pre>{JSON.stringify(input,null,2)}</pre>;
  const properties=schema?.properties;
  return <dl className="cw-case-input">{Object.entries(input).map(([key,value])=>{
    const field=properties && typeof properties==="object" && !Array.isArray(properties) ? properties[key] : null;
    const title=field && typeof field==="object" && !Array.isArray(field) && typeof field.title==="string" ? field.title : key;
    const demo=obj(example)[key];
    const source=example===undefined ? "" : isSlot(demo)||isValueSlot(demo)?"学生提供":"教师指定";
    return <div key={key} className={refs(value).length?"cw-case-attachment":undefined}><dt>{title}{source && <small> · {source}</small>}</dt><dd>{isLocalFileUsed(value)?"已使用本机文件（未提交原件）":isValueSlot(value)?"学生填写":isSlot(value)?("学生本机选择 · "+String(obj(field)["x-extensions"]||"支持的文件格式")+" · 每份 ≤ "+String(obj(field)["x-size"]||20)+" MB"):refs(value).length?<FileList value={value}/>:typeof value==="boolean" ? (value?"是":"否") : typeof value==="object" ? JSON.stringify(value) : String(value)}</dd></div>;
  })}</dl>;
}
// Only format small rectangular, tab-separated tables. Free-form material
// stays intact, including any units, precision and original column labels.
function ReadingMaterial({title,content}:{title:string;content:string}) {
  const [header,...rows]=content.trim().split(/\r?\n/).map(line=>line.split("\t"));
  if(header.length<2 || header.length>6 || !rows.length || rows.length>12 ||
    rows.some(row=>row.length!==header.length))return <details><summary>{title}</summary><p>{content}</p></details>;
  const maxima=header.map((_,i)=>Math.max(...rows.map(row=>Number(row[i]))));
  return <div className="cw-sample-table"><table>
    <caption>{title}</caption>
    <thead><tr>{header.map((cell,i)=><th scope="col" key={i}>{cell}</th>)}</tr></thead>
    <tbody>{rows.map(([first,...cells],i)=><tr key={i}>
      <th scope="row">{first}</th>
      {cells.map((value,j)=><td key={j}>
        {Number.isFinite(maxima[j+1]) && maxima[j+1]>0 && Number(value)>0 &&
          <span aria-hidden><i style={{width:100*Number(value)/maxima[j+1]+"%"}}/></span>}
        {value}
      </td>)}
    </tr>)}</tbody>
  </table></div>;
}

export function TaskBrief({
  task, sources, showDescription = true, showSubmission = true, selfCheck = false,
}: {
  sources?:readonly Pick<PracticeTask,"id"|"title"|"outputContract">[];
  selfCheck?: boolean;
  showDescription?: boolean;
  showSubmission?: boolean;
  task: Pick<
    PracticeTask,
    | "mode" | "description" | "outputContract"
    | "requirements"
    | "materials"
    | "expectedOutput"
    | "acceptanceCriteria"
    | "cases"
    | "inputSchema" | "outputSchema" | "starter"
    | "minimumRuns" | "submissionMode" | "resultFields" | "includeDefinition" | "rubric" | "resource"
  >;
}) {
  const brief=learnerPracticeBrief(task);
  const checks=selfCheck?[...new Set([...brief.requirements,...brief.criteria])]:[];
  if(selfCheck)return <>
    <PracticeInputRequirements contract={task.outputContract} mode={task.submissionMode} sources={sources}/>
    {task.resource && <><h3>参考资料</h3><p>{task.resource}</p></>}
    {task.materials.map((m,i)=><ReadingMaterial key={i} title={m.title+(m.version?" · v"+m.version:"")} content={m.content}/>)}
    {!!checks.length && <fieldset className="cw-checks">
      <legend>提交前自查 <small>可选</small></legend>
      {checks.map(item=><label key={item}><input type="checkbox"/>{item}</label>)}
    </fieldset>}
  </>;
  return (
    <>
      {showDescription && <p>{brief.description}</p>}
      <PracticeInputRequirements contract={task.outputContract} mode={task.submissionMode} sources={sources}/>
      {!!brief.requirements.length && <><h3>任务要求</h3>
        <ul>{brief.requirements.map((v,i)=><li key={i}>{v}</li>)}</ul></>}
      {task.resource&&<><h3>参考资料</h3><p>{task.resource}</p></>}
      {brief.expectedOutput&&<><h3>预期输出</h3><p>{brief.expectedOutput}</p></>}
      {(showSubmission || !!brief.criteria.length) && <h3>{showSubmission?"验收标准":"自查要点"}</h3>}
      {brief.criteria.length?<ul>{brief.criteria.map((v,i)=><li key={i}>{v}</li>)}</ul>:showSubmission && <p>由评估者依据任务要求评价</p>}
      {task.mode==="instruction" ? showSubmission && <p>学生提交文字或链接，教师批阅。</p> : <>
      {showSubmission && <><h3>提交内容</h3>
      <p>{submissionSummary(task)}</p></>}
      {!!task.cases.length && <h3>测试案例 · {task.cases.length} 个</h3>}
      {task.cases.map((c) => (
        <details key={c.id}>
          <summary>{c.name}</summary>
          {c.description && <p>{c.description}</p>}
          <CaseInput input={c.input} schema={task.inputSchema ?? task.starter?.root.definition.inputSchema}/>
        </details>
      ))}
      </>}
      {task.materials.map((m, i) => (
        <details key={i}>
          <summary>{m.title}{m.version ? " · v"+m.version : ""}</summary>
          <p>{m.content}</p>
        </details>
      ))}
    </>
  );
}
function ReleaseDialog({title,dialogRef,busy,close,children}:{
  title:string; dialogRef:RefObject<HTMLDialogElement|null>; busy:boolean; close():void; children:ReactNode;
}) {
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({preventScroll: true});
    };
  }, []);
  return (
    <dialog ref={dialogRef} className="cw-card cw-dialog cw-publish-dialog" aria-label={title}
      onKeyDown={event => {
        if (event.key !== "Tab") return;
        const controls = [...event.currentTarget.querySelectorAll<HTMLElement>(
          'button:enabled, input:enabled, select:enabled, summary, a[href]'
        )].filter(control => control.getClientRects().length > 0);
        const first = controls[0], last = controls[controls.length - 1];
        const next = event.shiftKey && document.activeElement === first ? last
          : !event.shiftKey && document.activeElement === last ? first : undefined;
        if (next) { event.preventDefault(); next.focus(); }
      }}
      onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
      {children}
    </dialog>
  );
}

type HistoricalEdition = {
  courseId: string; title: string; revision: number; fullCourse: boolean;
  tasks: { id: string; title: string; roundId: string; roundNumber: number }[];
};

/** An already-issued edition does not use today's mutable draft or start a round. */
export function ClassReissuePanel({group,added,close}:{
  group:PracticeClass; added:string[]; close():void;
}){
  const options=useClassData<{editions:HistoricalEdition[]}>("reissue-options",{classId:group.id});
  const [edition,setEdition]=useState<HistoricalEdition>();
  const [selection,selectTasks]=useState<string[]>([]);
  const [recipients,selectRecipients]=useState(added);
  const [request,review]=useState<string>();
  const [busy,setBusy]=useState(false);
  const [sent,setSent]=useState(false);
  const [error,setError]=useState("");
  const dialogRef=useRef<HTMLDialogElement>(null);
  const targets=group.students.filter(s=>recipients.includes(s.id));
  const tasks=edition?.tasks.filter(t=>selection.includes(t.id))??[];
  const ready=!!edition && (edition.fullCourse || tasks.length>0) && targets.length>0;
  async function publish(){
    if(!request || busy || !ready || !edition)return;
    setBusy(true);
    setError("");
    try{
      await classRequest("reissue",{},{
        course:edition.courseId,revision:edition.revision,classId:group.id,mode:"reissue",
        fullCourse:edition.fullCourse,requestId:request,
        students:group.students.map(s=>s.id),recipients:targets.map(s=>s.id),
        taskIds:tasks.map(t=>t.id),expectedRounds:Object.fromEntries(tasks.map(t=>[t.id,t.roundId])),
      });
      setSent(true);
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  return <ReleaseDialog title="补发已发布的内容" dialogRef={dialogRef} close={close} busy={busy}>
    <header>
      <h2>{sent?"已补发":request?"核对补发信息":"补发已发布的内容"}</h2>
      <button disabled={busy} onClick={close}>关闭</button>
    </header>
    {options.error ? <p role="alert">{options.error} <button onClick={options.reload}>重试</button></p>
      : !options.data ? <p role="status">正在读取班级发放记录…</p>
      : !options.data.editions.length ? <p role="status">本班暂无可补发的课程或任务。</p>
      : <>
        <section className="ct-confirm cw-release-overview">
          <strong>{group.name} · {targets.length} 位学员</strong>
          {edition && <span>{edition.title} · v{edition.revision} · {edition.fullCourse?"整课学习权限":"仅任务"} · {tasks.length} 项任务</span>}
          <span>沿用原发放和轮次。已收到的内容不重复发放，其他学员和任务保持不变。</span>
        </section>
        {!request && <label>课程与版本
          <select value={edition?options.data.editions.indexOf(edition):""} onChange={e=>{
            setEdition(e.target.value ? options.data!.editions[Number(e.target.value)] : undefined);
            selectTasks([]);
          }}>
            <option value="">请选择已发版本</option>
            {options.data.editions.map((e,index)=><option key={index} value={index}>
              {e.title} · v{e.revision} · {e.fullCourse?"整课":"仅任务"}
            </option>)}
          </select>
        </label>}
        <fieldset><legend>接收学员</legend>
          {(request?targets:group.students).map(s=><label key={s.id} className="cw-class-choice">
            {!request && <input type="checkbox" checked={recipients.includes(s.id)}
              onChange={e=>selectRecipients(e.target.checked?[...recipients,s.id]:recipients.filter(id=>id!==s.id))}/>}
            {s.name || "未设置姓名"} · {s.number || s.id}
          </label>)}
        </fieldset>
        {edition && <fieldset><legend>补发任务</legend>
          {(request?tasks:edition.tasks).map(t=><label className="cw-class-choice" key={t.id}>
            {!request && <input type="checkbox" checked={selection.includes(t.id)}
              onChange={e=>selectTasks(e.target.checked?[...selection,t.id]:selection.filter(id=>id!==t.id))}/>}
            {t.title} · 第 {t.roundNumber} 轮
          </label>)}
          {!tasks.length && <p>{edition.fullCourse?"仅授予本版课程学习权限，不补发任务。":"请选择要补发的任务。"}</p>}
        </fieldset>}
        {error && <p role="alert">{error}</p>}
        {!sent && <footer>
          {request && <button disabled={busy} onClick={()=>{review(undefined);setError("");}}>返回修改</button>}
          <button className="cw-primary" disabled={!ready || busy} onClick={()=>{
            if(request)void publish();
            else {
              review(crypto.randomUUID());
              dialogRef.current?.scrollTo?.({top:0});
              dialogRef.current?.focus({preventScroll:true});
            }
          }}>{!request?"核对补发信息":busy?"正在补发…":"确认补发"}</button>
        </footer>}
      </>}
  </ReleaseDialog>;
}

/** Publishing a downstream task alone may leave no allowed input.
 * A past release is a candidate, never proof of a student's saved version. */
export function publicationSources(tasks:readonly PracticeTask[], available:readonly PracticeTask[],
  prior:readonly PracticeGroup[]|undefined, courseId:string, classId:string){
  return tasks.flatMap(task=>(task.outputContract?.references??[]).flatMap(link=>{
    if(!link.required || (link.allowSelf && link.input!=="workflow"))return [];
    const links=candidates(link);
    const known=links.map(source=>available.find(t=>t.id===source.taskId && t.outputContract?.outputs.some(o=>o.id===source.outputId)));
    if(known.some(source=>source && tasks.some(task=>task.id===source.id)))return [];
    const existing=prior?.some(group=>group.classId===classId && group.courseId===courseId &&
      links.some(source=>source.taskId===group.taskId));
    const missing=!!prior && !existing && known.length>0 && known.every(Boolean);
    return [{missing,task:task.title,source:known.map(t=>t?.title??"来源实践").join(" 或 ")||"来源实践"}];
  }));
}

export function PracticeSetting({scope,title,allowClosed,value,change}:{
  scope:string;title:string;allowClosed:boolean;value:boolean|"closed";change(value:boolean|"closed"):void;
}){
  return <label>{scope}
    <select value={value==="closed"?"closed":value?"required":"private"} aria-label={scope+" · "+title+" · 提交方式"}
      onChange={e=>change(e.target.value==="closed"?"closed":e.target.value==="required")}>
      {allowClosed && <option value="closed">本次不发放（保留已发记录）</option>}
      <option value="private">自主练习（免交）</option><option value="required">需要提交</option>
    </select>
  </label>;
}

export function PublishPanel({
  courseId,
  catalog, close, onPublished, editTask, taskId, pendingDraft=false, generalIds,
}: {
  courseId: string; generalIds?: readonly string[]; pendingDraft?:boolean; taskId?: string; editTask?(item:TaskExclusion):void;
  catalog?:{revision:number;copies:{id:string;title:string;body:string}[];publish(digest:string,confirmCopies:boolean):Promise<unknown>};
  close(): void; onPublished?(scope:"platform"|"class"):void;
}) {
  const authority=useAuthoringAccess();
  const sample=usePracticePreview();
  const [overrides,setOverrides]=useState<Record<string,boolean|"closed">>({});
  const [failed,setFailed]=useState<{id:string;reason:string}>();
  const [activeClass,setActiveClass]=useState("");
  const sending=useRef(false);
  const [toPlatform,selectPlatform]=useState(false);
  const [digest,reviewCatalog]=useState("");
  const [copies,confirmCopies]=useState("");
  const publicTarget=toPlatform && catalog;
  const preview = useClassData<{
    canPublishReading?: boolean;
    emptyPoints?: string[];
    openChapters?:string[];
    audience?: ClassPointAudience;
    tasks: PracticeTask[];
    excluded: TaskExclusion[];
    revision: number;
    digest?:string;
    issues?:string[];
  }>("preview", { course: courseId },0,!publicTarget);
  useEffect(()=>{if(preview.error)void authority.check();},[authority,preview.error]);
  const classes = useClassData<{ classes: PracticeClass[] }>("classes", {},0,!publicTarget);
  const groups = useClassData<{groups:PracticeGroup[]}>("groups",{},0,!publicTarget);
  const [snapshot, confirm] = useState<{groups:PracticeGroup[];digest?:string}>();
  const [selection, selectTasks] = useState<string[]|null>(null);
  const review = !!snapshot;
  const activate=useActivationGuard(review?"publish":"review");
  function groupFor(classId:string, id:string){
    return (snapshot?.groups ?? groups.data?.groups ?? []).filter(g => g.courseId===courseId && g.taskId===id && g.classId===classId)
      .sort((a,b)=>(b.roundNumber??0)-(a.roundNumber??0))[0];
  }
  const [choices, setChoices] = useState<string[]>([]),
    [completed, markCompleted] = useState<string[]>([]),
    [mode, setMode] = useState("update"),
    [requestId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState(""),
    [sent, setSent] = useState(false),
    [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [classQuery,searchClasses]=useState("");
  const query=classQuery.trim().toLocaleLowerCase();
  const filteredClasses=classes.data?.classes.filter(c=>c.name.toLocaleLowerCase().includes(query))??[];
  const classList=useRef<HTMLDivElement>(null);
  const classScroll=useRef(0);
  const editScroll = useRef<number | undefined>(undefined);
  const reviewButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || editScroll.current === undefined) return;
    if (review) {
      dialog.scrollTop = 0;
      dialog.focus({preventScroll:true});
    } else {
      if(classList.current)classList.current.scrollTop=classScroll.current;
      dialog.scrollTop = editScroll.current;
      editScroll.current = undefined;
      reviewButton.current?.focus({preventScroll:true});
    }
  }, [review]);
  const titles=taskChoiceTitles(preview.data?.tasks??[]);
  const taskName=(t:PracticeTask)=>titles.get(t.id)??t.title;
  const available = preview.data?.tasks.filter(t => !taskId || t.id === taskId) ?? [];
  const tasks = available.filter(t => !selection || selection.includes(t.id));
  const reading = !taskId && !!preview.data?.canPublishReading && mode === "update";
  const emptyPoints = preview.data?.emptyPoints ?? [];
  const issues=preview.data?.issues??[];
  const outdated=review && snapshot.digest!==preview.data?.digest;
  const ready = !outdated && !issues.length && !emptyPoints.length && (tasks.length > 0 || reading);
  const excluded = preview.data?.excluded.filter(t => !taskId || t.id === taskId) ?? [];
  const {draftOnly, incomplete} = publicationGroups(excluded, preview.data?.issues ? [] : generalIds);
  const title = publicTarget ? "发布课程到平台" : taskId ? "布置任务给班级" : "发布课程到班级";
  const audience = preview.data?.audience;
  const targets = classes.data?.classes.filter(c=>choices.includes(c.id)) ?? [];
  const submission=(classId:string,id:string)=>overrides[JSON.stringify([classId,id])]??sample?.requiresSubmission(courseId,id)??true;
  const byClass=targets.map(target=>{
    const selected=tasks.filter(t=>submission(target.id,t.id)!=="closed");
    return {target,selected,checks:publicationSources(selected,preview.data?.tasks??[],snapshot?.groups??groups.data?.groups,courseId,target.id)};
  });
  const missingSource=byClass.some(row=>row.checks.some(check=>check.missing));
  const emptyClass=!reading && byClass.find(row=>!row.selected.length);
  const hasSubmissions=tasks.some(t=>targets.some(c=>submission(c.id,t.id)===true));
  const settingLabel=(value:boolean|"closed")=>value==="closed"?"本次不发放":value?"需要提交":"自主练习（免交）";
  const deliveryRows=review && <section aria-label="逐班投递结果" aria-live="polite" className="cw-release-overview">
    {byClass.map(({target,checks})=><div key={target.id}>
      <strong>{target.name} · {completed.includes(target.id)?"已发布":failed?.id===target.id?"未完成":activeClass===target.id?"发布中…":"待发布"}</strong>
      {failed?.id===target.id && <p role="alert">{failed.reason}</p>}
      {sample && tasks.map(t=><p key={t.id}>{taskName(t)} · {settingLabel(submission(target.id,t.id))}</p>)}
      {checks.map((check,i)=><p key={i} role={check.missing?"alert":undefined}>「{check.task}」需要「{check.source}」的成果。
        {check.missing?"本班未发放必需来源，请返回修改并一同选择。":"来源版本待核实，请确认该班已有可用版本。"}</p>)}
    </div>)}
  </section>;
  async function publish() {
    if(publicTarget){
      if(busy || pendingDraft || !publicTarget.revision || !digest || (publicTarget.copies.length && copies!==digest))return;
      setBusy(true);setError("");
      try{
        await publicTarget.publish(digest,!!publicTarget.copies.length && copies===digest);
        setSent(true);onPublished?.("platform");
      }catch(e){setError((e as Error).message);}
      finally{setBusy(false);}
      return;
    }
    if (!review || !ready || emptyClass || missingSource || pendingDraft || !targets.length || !preview.data || busy || sending.current) return;
    sending.current=true;
    let current="";
    setFailed(undefined);
    setBusy(true);
    setError("");
    try {
      const revision=preview.data.revision;
      for (const {target,selected} of byClass.filter(row=>!completed.includes(row.target.id))) {
      current=target.id;
      setActiveClass(current);
      await authority.run(()=>{
        sample?.publish(courseId,target.id,Object.fromEntries(selected.map(t=>[t.id,submission(target.id,t.id)===true])),requestId);
        return classRequest(
        "publish",
        {},
        {
          course: courseId, taskId,
          taskIds: selected.map(t=>t.id),
          expectedRounds: Object.fromEntries(selected.map(t=>[t.id, groupFor(target.id,t.id)?.roundId??null])),
          revision,
          digest:snapshot.digest,
          classId: target.id,
          students: target.students.map((s) => s.id),
          mode,
          requestId,
        },
      );},"publish");
      markCompleted(ids=>[...ids,target.id]);
      }
      setSent(true);onPublished?.("class");
      dialogRef.current?.scrollTo?.({top:0});
    } catch (e) {
      const message=e instanceof Error?e.message:"";
      const reason=/[一-龥]/.test(message)?message:"未收到发布确认，请检查网络后重试。";
      setFailed({id:current,reason});
      setError("本次发布尚未全部完成。重试时只处理未确认的班级。");
      dialogRef.current?.scrollTo?.({top:0});
    } finally {
      sending.current=false;
      setActiveClass("");
      setBusy(false);
    }
  }
  return (
    <ReleaseDialog dialogRef={dialogRef} title={title} busy={busy} close={close}>
        <header>
          <h2>{sent ? (taskId ? "任务已布置" : "课程已发布") : title}</h2>
          <button disabled={busy} onClick={close}>
            关闭
          </button>
        </header>
        {catalog && !sent && <label>发布范围
          <select value={toPlatform?"platform":"class"} disabled={busy || completed.length>0} onChange={e=>{
            selectPlatform(e.target.value==="platform");
            confirm(undefined);reviewCatalog("");confirmCopies("");setError("");setChoices([]);selectTasks(null);
          }}>
            <option value="class">仅指定班级</option><option value="platform">公开到平台</option>
          </select>
        </label>}
        {publicTarget ? sent ? <p role="status">已发布到平台。</p> : <>
          <p>本次将公开第 {publicTarget.revision} 版草稿中的所有章节。班级提交和私人作品不会公开。</p>
          {pendingDraft || !publicTarget.revision ? <p role="alert">请先保存全部草稿修改。</p> :
            <CourseReadinessPanel key={publicTarget.revision} courseId={courseId} draft onReview={reviewCatalog}/>}
          {publicTarget.copies.length>0 && <>
            <h3>以下副本将创建新的公开学习点</h3>
            {publicTarget.copies.map(c=><details key={c.id}><summary>{c.title}</summary><p>{c.body}</p></details>)}
            <label><input type="checkbox" disabled={!digest || busy} checked={!!digest && copies===digest}
              onChange={e=>confirmCopies(e.target.checked?digest:"")}/>确认公开以上内容，原件及历史记录仍留在原范围。</label>
          </>}
          {error && <p role="alert">{error}</p>}
          <footer><button onClick={close} disabled={busy}>返回修改</button>
            <button className="cw-primary" disabled={busy || pendingDraft || !digest || !publicTarget.revision ||
              (!!publicTarget.copies.length && copies!==digest)} onClick={()=>void publish()}>确认发布到平台</button></footer>
        </> : sent ? (
          <>
            {deliveryRows}
            <p>{targets.map(c=>c.name).join("、")} 的学生可以从“我的课程”进入学习。</p>
            {tasks.some(t=>titles.has(t.id)) && <p>已发任务 · {tasks.map(taskName).join("、")}</p>}
            {hasSubmissions && <Link
              to={
                "/teaching/submissions?" + new URLSearchParams({course:courseId,...(tasks.length===1 ? {task:tasks[0].id} : {})})
              }
            >
              查看班级提交
            </Link>}
            <footer><button className="cw-primary" onClick={close}>完成</button></footer>
          </>
        ) : (
          <>
            {(preview.error || classes.error) && (
              <p role="alert">{preview.error || classes.error}</p>
            )}
            {!sample && <small>正式发放的任务需要提交。免交设置和里程碑连线仅供预览，不随课程发布。</small>}
            {sample && <PreviewBadge description="只模拟发放到示例班级，不发送真实作业。"/>}
            {deliveryRows}
            {outdated && <p role="alert">发布内容已有变化，请返回重新核对。</p>}
            {!!issues.length && <p role="alert">{releaseIssueMessage(issues,[...available,...(preview.data?.excluded??[])])??"请检查课程结构和学习要求。"}</p>}
            {!!emptyPoints.length && <p role="alert">以下学习点缺少学习内容，请补充正文或可发布的实践任务后再发布。{emptyPoints.join("、")}</p>}
            {pendingDraft&&<p role="alert">请先保存本页修改，再发布课程。</p>}
            {!review && classes.data && <fieldset className="cw-recipients">
              <legend>接收班级 · 已选 {targets.length} 个</legend>
              {classes.data.classes.length>8 && <input type="search" aria-label="查找接收班级" placeholder="查找班级…"
                value={classQuery} onChange={e=>searchClasses(e.target.value)}/>}
              <div ref={classList} onScroll={event=>{classScroll.current=event.currentTarget.scrollTop;}}>
                {filteredClasses.map(c=><label key={c.id} className="cw-class-choice">
                  <input type="checkbox" disabled={busy || completed.length>0 || !c.students.length} checked={choices.includes(c.id)}
                    onChange={e=>setChoices(ids=>e.target.checked ? [...ids,c.id] : ids.filter(id=>id!==c.id))}/>
                  <span>{c.name} · {c.students.length} 人 {completed.includes(c.id) ? " · 已发布" : ""}</span>
                </label>)}
                {!classes.data.classes.length && <Link to="/teaching/classes">先创建班级</Link>}
                {!!classes.data.classes.length && !filteredClasses.length &&
                  <small role="status">没有匹配的班级，已选范围不变。</small>}
              </div>
            </fieldset>}
            {preview.data && (
              <>
                <section className="ct-confirm cw-release-overview">
                  <strong>{review ? "请确认投递范围" : "本次投递"} · 草稿 v{preview.data.revision}</strong>
                  {preview.data.openChapters && <span>本版开放章节 · {preview.data.openChapters.join("、")}</span>}
                  {targets.length ? <>
                    {byClass.map(({target,selected})=>{
                      const required=selected.filter(t=>submission(target.id,t.id)===true).length;
                      return <span key={target.id}>{target.name} · {target.students.length} 人
                        {tasks.length>0 && <> · 需提交 {required} 项
                          {selected.length>required && ` · 免交 ${selected.length-required} 项`}
                          {tasks.length>selected.length && ` · 不发放 ${tasks.length-selected.length} 项`}</>}
                      </span>;
                    })}
                    <span>{targets.length} 个班级 · {targets.reduce((n,c)=>n+c.students.length,0)} 人次 · {reading && !tasks.length?"仅发布课程内容":mode==="update"?"发布或更新任务":mode==="reissue"?"更新并补发给后来入班的学生":"全班开始新一轮"}</span>
                  </> : <span>请先选择接收班级</span>}
                </section>
                {audience && targets.map(target=>{
                  const added=newPointAudience(audience,target.id,target.students.length);
                  if(!added.length) return null;
                  return <details key={target.id} open={review}>
                    <summary>{target.name} · 新增可见学习点 {added.length} 个</summary>
                    <ul>{added.map(point=><li key={point.id}>{point.title} · 新增 {point.count} 人可见</li>)}</ul>
                  </details>;
                })}
                {!review && <>            <label>
              投递方式
              <select
                aria-label="投递方式"
                disabled={busy || completed.length>0}
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value);
                  setOverrides({});
                  selectTasks(e.target.value==="new-round" && !taskId ? [] : null);
                }}
              >
                <option value="update">{reading && !tasks.length ? "仅发布课程内容" : "发布或更新任务"}</option>
                <option value="reissue">更新并补发给后来入班的学生</option>
                <option value="new-round">全班开始新一轮</option>
              </select>
            </label></>}
                {!review && groups.error && <p role="alert">{groups.error}</p>}
                <h3>{reading && !tasks.length ? "仅发布课程内容" : sample ? "按班选择发放方式" : `学生将收到 · ${tasks.length} 项实践任务`}</h3>
                {mode==="new-round" && <p>仅勾选的任务开启新一轮。保留历史提交，原有补交和修改权限不变。</p>}
                {!review && !taskId && available.length>1 && <button type="button" onClick={()=>selectTasks(tasks.length===available.length?[]:null)}>{tasks.length===available.length?"取消全选":"全选任务"}</button>}
                {(review?tasks:available).map((t) => (
                  <div key={t.id} className="cw-issue-choice">
                    {!review && !taskId && <label>
                      <input type="checkbox" checked={tasks.includes(t)} onChange={e=>selectTasks(e.target.checked?[...tasks.map(x=>x.id),t.id]:tasks.filter(x=>x!==t).map(x=>x.id))}/>
                      {taskName(t)}
                    </label>}
                    {(review || taskId) && <strong>{taskName(t)}</strong>}
                    {sample && !review && tasks.includes(t) && <>
                      {!targets.length && <small>选择接收班级后可分别设置是否提交。</small>}
                      {targets.map(c=><PracticeSetting key={c.id} scope={c.name} title={taskName(t)} allowClosed={!taskId}
                        value={submission(c.id,t.id)} change={value=>setOverrides(v=>({...v,[JSON.stringify([c.id,t.id])]:value}))}/>)}
                    </>}
                    {preview.data?.issues && (!sample || targets.some(c=>submission(c.id,t.id)===true)) && <small>{completionLabel(t.completionCriterion)}</small>}
                    {tasks.includes(t) && (snapshot||groups.data) && targets.map(target=>{
                      if(submission(target.id,t.id)==="closed")return <small key={target.id}>{target.name} · 本次不发放，保留已发记录</small>;
                      const group=groupFor(target.id,t.id);
                      return <small key={target.id}>{target.name} · {group ?
                        <>第 {group.roundNumber} 轮{mode==="new-round"?" → 第 "+((group.roundNumber??0)+1)+" 轮":" · 沿用本轮"} · 已提交 {group.submitted} 人 · 已通过 {group.accepted} 人</>:
                        "首次发放 · 第 1 轮"}</small>;
                    })}
                    {t.starter&&<p>{t.starter.root.definition.name} · v{t.starter.root.definition.revision}　{resourceList(t.starter).length?"学生需绑定　"+resourceList(t.starter).join("、"):"无需绑定外部资源"}</p>}
                    {sample && targets.length && tasks.includes(t) ? [true,false].map(required=>{
                      const groups=targets.filter(c=>submission(c.id,t.id)===required);
                      if(!groups.length)return null;
                      return <details key={String(required)}>
                        <summary>预览学生题面 · {settingLabel(required)} · {groups.map(c=>c.name).join("、")}</summary>
                        <TaskBrief task={t} sources={preview.data?.tasks} showSubmission={required}/>
                      </details>;
                    }) : <details>
                      <summary>预览学生题面</summary>
                      <TaskBrief task={t} sources={preview.data?.tasks} showSubmission={sample?.requiresSubmission(courseId,t.id)??true}/>
                    </details>}</div>
                ))}
                {available.length>tasks.length && <p>不变更 · {available.filter(t=>!tasks.includes(t)).map(taskName).join("、")}</p>}
                {reading && !tasks.length && <p role="status">学生可先阅读学习内容，已布置的任务保持不变。</p>}
                {!reading && available.length>0 && !tasks.length && <p role="status">请选择要发放的任务。</p>}
                {!reading && !available.length && <p role="status">{taskId ? "这项任务暂时无法布置给班级。" : "请先添加可阅读的学习内容或可发布的实践任务。"}</p>}
                {draftOnly.length > 0 && <section className="cw-release-group">
                  <h3>仅保存在课程草稿中 · {draftOnly.length} 项</h3>
                  <p>{draftPracticeNotice}</p>
                  <ul>{draftOnly.map(item => <li key={item.id}>
                    <strong>{item.title}</strong>
                    {!review && editTask && <button onClick={() => editTask({...item, field:"type"})}>编辑任务</button>}
                  </li>)}</ul>
                </section>}
                {incomplete.length > 0 && <section className="cw-release-group">
                  <h3>尚未满足发布条件 · {incomplete.length} 项</h3>
                  <p>{issues.some(issue=>issue.startsWith("task:")) ? "请先完善已安排的任务，再发布课程。" : "以下任务本次不会发给学生。完善后可再发布。"}</p>
                  <ul>{incomplete.map(item => <li key={item.id}>
                    <div><strong>{item.title}</strong><small>{item.reason}</small></div>
                    {!review && editTask && <button onClick={()=>editTask(item)}>{item.field==="knowledge"?`关联${pointLabel}`:"去完善"}</button>}
                  </li>)}</ul>
                </section>}
              </>
            )}

            <p>
              {emptyClass ? "请为"+emptyClass.target.name+"至少选择一项需发放的任务，或取消该班。" : sample && !hasSubmissions && tasks.length>0 ? "免交练习不会产生待批记录。" : mode === "new-round"
                ? "每位班内学生都会收到所选任务的新待办。"
                : "已开始的学生继续原题面，已交记录保留原版本。"}
            </p>
            {error && <p role="alert">{error}</p>}
            <footer>
              {review&&!completed.length&&<button disabled={busy} onClick={event=>{if(!activate(event))return;confirm(undefined);setError("");setFailed(undefined);}}>返回修改</button>}
              <button
                disabled={!!emptyClass || (!review && !groups.data) || (review && missingSource) || pendingDraft || !ready || !targets.length || busy}
                className="cw-primary"
                ref={reviewButton}
                onClick={event=>{if(!activate(event))return;if(review) void publish(); else {
                  editScroll.current = dialogRef.current?.scrollTop;
                  confirm({groups:groups.data?.groups??[],digest:preview.data?.digest});
                }}}
              >
                {!review?"核对投递信息":busy ? "正在发布…" : completed.length ? "继续发布剩余班级" : taskId ? "确认布置" : "确认发布"}
              </button>
            </footer>
          </>
        )}
    </ReleaseDialog>
  );
}
