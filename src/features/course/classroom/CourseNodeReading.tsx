import { practiceLabel, pointLabel } from "./labels";
import type { ReactNode } from "react";
import { BookOpen, ChevronRight, FileText, Workflow } from "lucide-react";
import type { ClassCourseMap, CourseMapNode } from "./courseMap";

type DetailProps = {
  node: CourseMapNode;
  map: ClassCourseMap;
  taskStates?: ReadonlyMap<string, string>;
  previousTasks?: ReactNode;
};

export function CourseNodeReading({
  node,
  map,
  openTask,
  taskStates,
  openNode,
  previousTasks,
  tasksOnly,
  progress,
  notices,
  activities,
  simulateReading,
  openMaterial,
}: DetailProps & {
  openTask(id: string): void;
  openNode(id: string): void;
  tasksOnly?: boolean;
  progress?: string;
  notices?:ReactNode;
  activities?:ReactNode;
  simulateReading?:boolean;
  openMaterial?(id:string):void;
}) {
  const chapter = map.chapters.findIndex((c) =>
    c.nodes.some((n) => n.id === node.id),
  );
  const prior = new Set(
    map.relations
      ?.filter((edge) => edge.target === node.id)
      .map((edge) => edge.source),
  );
  const related = map.chapters
    .flatMap((c) => c.nodes)
    .filter((n) => prior.delete(n.id));
  return (
    <article className="course-reading">
      <div className="cr-eyebrow">
        <BookOpen size={15} />第 {chapter + 1} 章 ·{" "}
        {map.chapters[chapter]?.title}
      </div>
      <h2>{node.title}</h2>
      {progress && <small>{progress}</small>}
      {notices}
      {!tasksOnly && (
        <>
          <section>
            <h3>学习内容</h3>
            {node.content ? <p className="ct-read">{node.content}</p> : !node.tasks.length && !activities && <p>尚无学习内容。</p>}
            {activities}{(!activities || simulateReading) && (node.readingRequired && <p>需确认读完正文{node.minimumReadingSeconds ? "，最低阅读 "+node.minimumReadingSeconds+" 秒" : ""}。</p>)}
          </section>
          <section>
            <h3>关联材料</h3>
            {node.materials.map((m) => (
              <details key={m.id}>
                <summary>
                  <FileText size={15} /> {m.title} · v{m.version ?? 1}
                </summary>
                <p>{m.content}</p>
                {openMaterial && <button type="button" onClick={()=>openMaterial(m.id)}>打开材料</button>}
              </details>
            ))}
            {!node.materials.length && <p>暂无关联材料</p>}
          </section>
        </>
      )}
      <section>
        <h3>{practiceLabel} · {node.tasks.length}</h3>
        {node.tasks.map((t) => (
          <button
            key={t.id}
            className="cr-link"
            disabled={!!taskStates && !taskStates.has(t.id)}
            onClick={() => openTask(t.id)}
          >
            <Workflow size={16} />
            <span>
              {t.title}
              {t.required && t.completionCriterion==="accepted" ? " · 需评价通过" : ""}
              {taskStates ? " · " + (taskStates.get(t.id) ?? "尚未布置") : ""}
            </span>
            <ChevronRight size={14} />
          </button>
        ))}
        {previousTasks}
        {!node.tasks.length && <p>暂无对应{practiceLabel}</p>}
      </section>
      {!tasksOnly && (
        <section>
          <h3>前置{pointLabel}</h3>
          {related.length ? (
            related.map((n) => (
              <button
                className="cr-link"
                key={n.id}
                onClick={() => openNode(n.id)}
              >
                {n.title} · {map.relations?.some(edge=>edge.target===node.id && edge.source===n.id && edge.strength!=="soft")?"必修":"建议"}
                <ChevronRight size={14} />
              </button>
            ))
          ) : (
            <p>没有前置要求。</p>
          )}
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
