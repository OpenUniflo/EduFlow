import { DocumentSegmentContent } from "@/features/material/reader/DocumentMaterialViewer";
import { coursePositionLabel, practiceLabel, pointLabel } from "./labels";
import { Fragment, type ComponentProps, type ReactNode } from "react";
import { Play, Flag, BookOpen, ChevronRight, FileText, Workflow, CheckCircle2, CirclePlay } from "lucide-react";
import { TaskChain } from "./courseSurface";
import "./courseReading.css";
import { linkedPractices,type ClassCourseMap,type CourseMapNode } from "./courseMap";

export function ActivityCue({label}:{label?:string}) {
  return label ? <span className="ef-study-action"><Play size={14} fill="currentColor" aria-hidden/>{label}</span> : <ChevronRight size={14}/>;
}

export function CourseExercise({action,title,questions,added,required,done,started,reason,onOpen}:{
  action?:string;title:string;questions?:number;added:boolean;required:boolean;done:boolean;started:boolean;reason?:string;onOpen():void;
}) {
  const Icon=done?CheckCircle2:CirclePlay;
  return <div className="cr-exercise">
    <button type="button" className="cr-link" disabled={!!reason} onClick={onOpen}>
      <Icon size={16}/><span>{title}
        <small>{questions ? questions+" 题 · " : ""}{added?"本课追加 · ":""}{required?"必修":"选学"}{done?" · 已完成 · 复习":started && !action?" · 进行中":""}</small>
      </span><ActivityCue label={reason ? undefined : action}/>
    </button>
    {reason && <small>{reason}</small>}
  </div>;
}

type DetailProps = {
  chapterId?:string;
  lessonTitle?:string;
  node: CourseMapNode;
  map: ClassCourseMap;
  taskAction?: {id:string;label:string};
  listedNext?: string;
  taskStates?: ReadonlyMap<string, string>;
  previousTasks?: ReactNode;
};

export function CourseNodeReading({
  chapterId,
  lessonTitle,
  node,
  map,
  openTask,
  taskStates, listedNext, taskAction,
  taskTitles,
  unavailableLabel="尚未布置",
  independent,
  openNode,
  previousTasks,
  tasksOnly,
  restricted,
  progressView,
  milestones,
  progress,
  notices,
  activities,
  readingConfirmation,
  openMaterial,
}: DetailProps & {
  openTask(id: string): void;
  openNode(id: string): void;
  taskTitles?: ReadonlyMap<string,string>;
  unavailableLabel?:string;
  independent?: Pick<ReadonlySet<string>, "has">;
  tasksOnly?: boolean;
  restricted?: boolean;
  milestones?:ReadonlyMap<string,unknown>;
  progressView?:Omit<ComponentProps<typeof TaskChain>,"id"> & {restricted?:boolean};
  progress?: string;
  notices?:ReactNode;
  activities?:ReactNode;
  readingConfirmation?:ReactNode;
  openMaterial?(id:string):void;
}) {
  const chapter = map.chapters.findIndex((c) =>
    (!chapterId || c.id===chapterId) && c.nodes.some((n) => n.id === node.id),
  );
  const prior = new Set(
    map.relations
      ?.filter((edge) => edge.target === node.id)
      .map((edge) => edge.source),
  );
  const tasks=progressView ? node.tasks.filter(t=>progressView.relations.visible.has(t.id) &&
    (!progressView.relations.selected || progressView.relations.selected===t.id)) : node.tasks;
  const milestone=progressView && tasks.length===1 ? progressView.relations.cards.get(tasks[0].id) : undefined;
  const linked=linkedPractices(map,node).filter(task=>!taskStates || taskStates.has(task.id));
  const related = map.chapters
    .flatMap((c) => c.nodes)
    .filter((n) => prior.delete(n.id));
  return (
    <article className="course-reading">
      <div className="cr-eyebrow">
        <BookOpen size={15} />第 {chapter + 1} 章 ·{" "}
        {coursePositionLabel(map.chapters[chapter]?.title, lessonTitle === node.title ? undefined : lessonTitle, milestone ? node.title : undefined)}
      </div>
      <h2>{milestone?.title ?? node.title}</h2>
      {progressView ? <small>{tasks.length?null:"这个学习点没有已标记的实践任务"}</small> :
        progress && <small>{progress}</small>}
      {notices}
      {!tasksOnly && !restricted && !progressView && (
        <>
          {node.content?.trim() && <section>
            <h3>学习内容</h3>
            <p className="ct-read">{node.content}</p>
            {node.readingRequired && (readingConfirmation ?? (
              <p>需确认读完正文{node.minimumReadingSeconds ? "，最低阅读 "+node.minimumReadingSeconds+" 秒" : ""}。</p>
            ))}
          </section>}
          {activities}
          {node.materials.length > 0 && <section>
            <h3>关联材料</h3>
            {node.materials.map((m) => (
              <details key={m.id}>
                <summary>
                  <FileText size={15} /> {m.title}{m.version != null && " · v" + m.version}
                  <small>{openMaterial ? "打开全文" : "仅可读节选"}</small>
                </summary>
                {!openMaterial && m.segments?.length ? m.segments.map(segment =>
                  <article key={segment.id} className="cr-material" data-segment-id={segment.id}>
                    <h4>{segment.page && `第 ${segment.page} 页 · `}{segment.title}</h4>
                    {segment.content && <DocumentSegmentContent content={segment.content} />}
                  </article>) : <p>{m.content}</p>}
                {openMaterial && <button type="button" onClick={()=>openMaterial(m.id)}>打开材料</button>}
              </details>
            ))}
          </section>}
        </>
      )}
      {!restricted && tasks.length > 0 && <section>
        {!milestone && <h3>{progressView?"里程碑":practiceLabel} · {tasks.length}</h3>}
        {tasks.map((t) => (
          <Fragment key={t.id}>
          <button
            className="cr-link"
            aria-current={t.id === listedNext && !progressView ? "step" : undefined}
            disabled={!!taskStates && !taskStates.has(t.id)}
            onClick={() => openTask(t.id)}
          >
            {milestones?.has(t.id) ? <Flag className="cw-point-flag" size={16} aria-label="里程碑" role="img"/> : <Workflow size={16} />}
            <span>
              {milestone && "打开任务 · "}{taskTitles?.get(t.id) ?? t.title}
              {!independent?.has(t.id) && t.required && t.completionCriterion==="accepted" ? " · 需评价通过" : ""}
              {taskStates && <small>{taskStates.get(t.id) ?? unavailableLabel}</small>}
            </span>
            <ActivityCue label={!progressView && taskAction?.id===t.id ? taskAction.label : undefined}/>
          </button>
          {progressView && <TaskChain id={t.id} relations={progressView.relations} trace={progressView.trace}/>}
          </Fragment>
        ))}
      </section>}
      {!restricted && !progressView && linked.length>0 && <section>
        <h3>相关实践</h3>
        {linked.map(task=><button className="cr-link" key={task.id} onClick={()=>openTask(task.id)}>
          <Workflow size={16}/><span>{taskTitles?.get(task.id) ?? task.title} · 位于「{task.point}」</span><ChevronRight size={14}/>
        </button>)}
      </section>}
      {!progressView && previousTasks}
      {!tasksOnly && (!progressView || progressView.restricted) && related.length > 0 && (
        <section>
          <h3>前置{pointLabel}</h3>
          {related.map((n) => (
            <button
              className="cr-link"
              key={n.id}
              onClick={() => openNode(n.id)}
            >
              <span>{n.title}<small>{map.relations?.filter(edge=>edge.target===node.id && edge.source===n.id).map(edge=>{
                const condition=edge.condition;
                if(edge.strength==="soft")return "建议先学";
                if(condition?.kind==="accepted")return "需通过实践 · "+(taskTitles?.get(condition.taskId)??n.tasks.find(t=>t.id===condition.taskId)?.title??"指定任务");
                return condition?.kind==="mastered"?"需掌握":"需完成学习";
              }).join(" · ")}</small></span>
              <ChevronRight size={14} />
            </button>
          ))}
        </section>
      )}
    </article>
  );
}

export function CourseTaskStop({
  node,
  map,
  taskStates,
  previousTasks,
  taskId,
  openTask,
  openNode,
  preview,
}: DetailProps & {
  taskId: string;
  openTask(): void;
  openNode(id: string): void;
  preview: boolean;
}) {
  const task = node.tasks.find((t) => t.id === taskId);
  if (!task) return null;
  const active = !taskStates || taskStates.has(taskId);
  const covered = map.chapters
    .flatMap((c) => c.nodes)
    .filter((n) => n.tasks.some((t) => t.id === taskId));
  return (
    <article className="course-reading">
      <div className="cr-eyebrow">
        <Workflow size={16} />
        {practiceLabel}
      </div>
      <h2>{task.title}</h2>
      <p>
        {taskStates?.get(taskId) ?? (active ? "只读预览" : "该任务尚未布置。")}
      </p>
      <section>
        <h3>关联{pointLabel}</h3>
        {covered.map((n) => (
          <button className="cr-link" key={n.id} onClick={() => openNode(n.id)}>
            {n.title}
            <ChevronRight size={14} />
          </button>
        ))}
      </section>
      {previousTasks}
      {active && (
        <button className="cw-primary cr-start" onClick={openTask}>
          {preview ? "预览学生任务" : `进入${practiceLabel}`}
        </button>
      )}
    </article>
  );
}
