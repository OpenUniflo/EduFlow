import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import { hasWebGL2 } from "@/shared/browser/webgl";
import {courseEditionLabel,directoryPointPath} from "@/features/course/classroom/courseDirectory";
import { ArrowRight, BookOpen, ChevronRight, Lock, X } from "lucide-react";
import {ClassPracticeNextLinks,PracticeNextLinks} from "@/features/course/PracticeNextLinks";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { archiveCourseProgress, type ArchiveCourse, type ArchiveEdge, type ArchiveModel, type ArchiveNode } from "../model/atlasModel";
import { anchoredPopoverPosition, type PopoverAnchor } from "../model/anchoredPopover";
import { PreviewBadge } from "@/shared/ui/PreviewBadge";
import { archivePointContext } from "../model/classroomCourses";
import type { ClassMapPoint } from "@/features/course/learningPoints/classMap";
import { knowledgeStateLabelFor } from "@/shared/learning/knowledgePresentation";

export function ArchiveLevelChip({ level, onSelect }: { level: number; onSelect(level: 0 | 1 | 2): void }) {
  return (
    <div className="ef-atlas-level ef-ui-glass ef-ui-glass--regular" role="group" aria-label="地图显示层级">
      {["领域", "主题", "知识"].map((label, index) => <button key={label} type="button" className={index === level ? "is-on" : ""} aria-pressed={index === level} onClick={() => onSelect(index as 0 | 1 | 2)}>{label}</button>)}
    </div>
  );
}

const COURSE_STATE_LABEL: Record<ArchiveCourse["state"], string> = {
  active: "在学",
  draft: "草稿",
  recommended: "可加入",
  published: "已发布"
};

export function ArchiveCourseRows({ courses, onFocusCourse, onOpenCourse }: {
  courses: readonly ArchiveCourse[];
  onFocusCourse(courseId: string, event: React.MouseEvent<HTMLButtonElement>): void;
  onOpenCourse(courseId: string, origin?: DOMRect): void;
}) {
  return <>
      {courses.map((course) => {
        const issued = course.classroom;
        const source = issued ? `班级课程 · ${issued.className} · v${issued.revision}`
          : [course.source==="personal"?"个人课程":course.source==="platform"?"平台课程":undefined,
            courseEditionLabel(course.revision),COURSE_STATE_LABEL[course.state]].filter(Boolean).join(" · ");
        const next = issued ? !issued.nextPractice && issued.summary : !course.nextPractice && course.nextLabel;
        const label = `${course.title} · ${source}`;
        const focusLabel = `${hasWebGL2() ? "在地图中定位" : "查看课程摘要"} ${label}`;
        return (
        <Fragment key={course.id}>
        <div className="ef-archive-course-mini-row">
          <button type="button" className="ef-archive-course-mini-main" onClick={event => onFocusCourse(course.id, event)}
            aria-label={focusLabel} title={focusLabel}>
            <b>{course.title}</b>
            <small>{source}</small>
            {next && <small title={next}>{next}</small>}
          </button>
          <em>{archiveCourseProgress(course) ?? "暂无进度"}</em>
          <button type="button" className="ef-archive-course-mini-go ef-atlas-course-enter"
            onClick={event => onOpenCourse(course.id,event.currentTarget.getBoundingClientRect())}
            aria-label={`进入课程 ${label}`}>进入<ArrowRight size={12} aria-hidden /></button>
        </div>
        {course.nextPractice && <PracticeNextLinks source="archive" next={course.nextPractice} scope={"自主学习 · "+course.title}/>}
        {course.classroom?.nextPractice && <ClassPracticeNextLinks source="archive" next={course.classroom.nextPractice}
          scope={course.classroom.className+" · "+course.title}/>}
        </Fragment>
      );})}
      {!courses.length ? <p className="ef-archive-muted">还没有可进入的课程。</p> : null}
  </>;
}

/** The always-reachable Course entry: existing Courses only, never a fake row. */
export function ArchiveCourseMini({ model, anchor, onClose, onFocusCourse, onOpenCourse }: {
  model: ArchiveModel;
  anchor: PopoverAnchor;
  onClose(): void;
  onFocusCourse(courseId: string, event: React.MouseEvent<HTMLButtonElement>): void;
  onOpenCourse(courseId: string): void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const [position, setPosition] = useState(() => anchoredPopoverPosition(
    anchor,
    { width: 348, height: 460 },
    { width: typeof window === "undefined" ? 1440 : window.innerWidth, height: typeof window === "undefined" ? 900 : window.innerHeight }
  ));
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const reposition = () => {
      const rect = panel.getBoundingClientRect();
      setPosition(anchoredPopoverPosition(
        anchor,
        { width: rect.width, height: rect.height },
        { width: window.innerWidth, height: window.innerHeight }
      ));
    };
    reposition();
    window.addEventListener("resize", reposition);
    return () => window.removeEventListener("resize", reposition);
  }, [anchor]);
  return (
    <section ref={panelRef} className="ef-archive-course-mini ef-atlas-courses" aria-label="课程入口" style={{ left: position.left, top: position.top }}>
      <header><span><BookOpen size={13} aria-hidden />课程</span><button type="button" onClick={onClose}>收起</button></header>
      <ArchiveCourseRows courses={model.courses} onFocusCourse={onFocusCourse} onOpenCourse={onOpenCourse} />
    </section>
  );
}

export function ArchiveCourseFocusBar({ course, chapters, leftInset = 0, onOpen, onClose }: {
  course: ArchiveCourse;
  chapters: readonly { title: string }[];
  leftInset?: number;
  onOpen: (origin?: DOMRect) => void;
  onClose?: () => void;
}) {
  const progress = archiveCourseProgress(course);
  return (
    <div
      className="ef-atlas-coursebar ef-ui-glass ef-ui-glass--regular"
      role="status"
      aria-label="课程聚焦"
      style={{ left: `calc(50% + ${Math.round(leftInset / 2)}px)`, maxWidth: `calc(100% - ${leftInset + 32}px)` }}
    >
      <div className="ef-atlas-coursebar-title">
        <details className="ef-atlas-chapter-list" onKeyDown={event => {
          if (event.key === "Escape" && event.currentTarget.open) {
            event.stopPropagation();
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}>
          <summary>章节</summary>
          <ol>{chapters.map((chapter, index) => <li key={index}>{chapter.title}</li>)}</ol>
        </details>
        <span><b>{course.title}</b>
          {course.classroom && <small>{course.classroom.className} · v{course.classroom.revision}</small>}
          {!onClose && <small>点空白处返回地图 · 右键平移 · 适配全图看全部</small>}
        </span>
      </div>
      <div className="ef-atlas-coursebar-progress">
        {progress ? <>
          <span className="ef-atlas-progress-track" aria-hidden><i style={{ width: `${Math.max(0, Math.min(100, course.progress))}%` }} /></span>
          <small>{course.completedCount} / {course.requiredCount} 已学 · {progress}</small>
        </> : <small>暂无进度</small>}
      </div>
      <button type="button" className="ef-atlas-primary" onClick={(event) => onOpen(event.currentTarget.getBoundingClientRect())}>进入课程<ArrowRight size={14} aria-hidden /></button>
      {onClose && <button type="button" className="ef-atlas-icon-btn" onClick={onClose} aria-label="关闭课程摘要"><X size={15} aria-hidden /></button>}
    </div>
  );
}

export function ArchiveDraftFocusBar({ title, knowledgeCount, weeks, leftInset = 0 }: { title: string; knowledgeCount: number; weeks: number; leftInset?: number }) {
  return (
    <div
      className="ef-atlas-coursebar ef-atlas-draftbar ef-ui-glass ef-ui-glass--regular"
      role="status"
      aria-label="课程创建草稿"
      style={{ left: `calc(50% + ${Math.round(leftInset / 2)}px)`, maxWidth: `calc(100% - ${leftInset + 32}px)` }}
    >
      <div className="ef-atlas-coursebar-title">
        <span className="ef-atlas-coursebar-mark" aria-hidden><BookOpen size={16} /></span>
        <span><b>{title}</b><small>课程创建简报 · 草稿未创建</small></span>
      </div>
      <div className="ef-atlas-draft-meta">
        <span>学习点范围 <b>{knowledgeCount}</b></span>
        <span>预计 <b>{weeks}</b> 周</span>
      </div>
      {hasWebGL2() && <span className="ef-atlas-draft-hint">点空白处返回地图</span>}
    </div>
  );
}

const RELATION_LABEL: Record<string, string> = { prerequisite: "前置", enables: "使能", related: "相关" };

export function ArchiveNodePanel({ node, model, learningEntries, onLearn, onPractice, pointEntries, classPoints, onPointEntry, edges, topicName, learners, onClose, onSelectNode, onOpenCourse, focusedCourseId, onOpenFocusCourse }: {
  node: ArchiveNode;
  learningEntries?: {id:string;label:string;completed:boolean}[];
  onPractice?: ()=>void;
  onLearn?: (pathId:string)=>void;
  pointEntries?: {label:string;path:string}[];
  classPoints?:readonly ClassMapPoint[];
  onPointEntry?: (path:string)=>void;
  model: ArchiveModel;
  edges: readonly ArchiveEdge[];
  topicName: string;
  learners: readonly { name: string; color: string; has: boolean }[];
  onClose: () => void;
  onSelectNode: (id: string) => void;
  onOpenCourse: (courseId: string, origin?: DOMRect) => void;
  focusedCourseId?: string | null;
  onOpenFocusCourse?: (knowledgeId: string) => void;
}) {
  const neighbours = edges
    .filter((edge) => edge.source === node.id || edge.target === node.id)
    .flatMap((edge) => {
      const otherId = edge.source === node.id ? edge.target : edge.source;
      const other = model.nodeById.get(otherId);
      return other ? [{ node: other, relation: edge.relation, direction: edge.source === node.id ? "out" : "in" }] : [];
    })
    .sort((left, right) => left.relation.localeCompare(right.relation) || left.node.title.localeCompare(right.node.title))
    .slice(0, 8);
  const issued = focusedCourseId && model.courses.some(course => course.id === focusedCourseId && course.classroom);
  const {courses,scope,authorOnly,chooseRevision}=archivePointContext(node,model.courses,classPoints);
  return (
    <aside className="ef-atlas-detail ef-ui-glass ef-ui-glass--regular" data-floating-panel aria-label={`${node.title} 学习点详情`}>
      <header>
        <div>
          <span className="ef-atlas-detail-kicker"><i style={{ background: node.color }} aria-hidden />{node.domainTitle}<em>·</em>{topicName}</span>
          <h2>{node.title}</h2>
        </div>
        <button type="button" className="ef-atlas-icon-btn" onClick={onClose} aria-label="关闭学习点详情"><X size={15} aria-hidden /></button>
      </header>
      <div className="ef-atlas-detail-badges">
        <span className={`ef-atlas-status status-${node.status}`}>{scope}</span>
        {node.isMine || issued ? <span>我的学习状态 · {knowledgeStateLabelFor(node.status)}</span> : null}
      </div>
      <p className="ef-atlas-detail-description">{chooseRevision && !focusedCourseId ? "各课程使用的修订不同，请选择课程查看对应正文。" : node.description}</p>
      {!!learningEntries?.length && !focusedCourseId && <section>
        <h3>直接学习</h3>
        <div className="ef-atlas-course-links">{learningEntries.map(entry=>
          <button type="button" key={entry.id} onClick={()=>onLearn?.(entry.id)}>
            <BookOpen size={12} aria-hidden />{entry.label}<ArrowRight size={12} aria-hidden />
          </button>)}
          {onPractice && learningEntries.some(entry=>entry.completed) && <button type="button" onClick={onPractice}>
            个人工作流练习<ArrowRight size={12} aria-hidden />
          </button>}
        </div>
      </section>}
      {!!pointEntries?.length && !focusedCourseId && <section>
        <h3>{!learningEntries?.length && !courses.length && pointEntries.length===1 && !authorOnly ?
          "进入课程学习" : pointEntries.length>1 ? "选择课程" : "所在课程"}</h3>
        <div className="ef-atlas-course-links">{pointEntries.map(entry=>
          <button type="button" key={entry.path} onClick={()=>onPointEntry?.(entry.path)}>
            <BookOpen size={12} aria-hidden />{entry.label}<ArrowRight size={12} aria-hidden />
          </button>)}</div>
      </section>}
      {model.courses.map(course=>{
        if(focusedCourseId && focusedCourseId!==course.id)return null;
        const next=course.classroom?.nextPractice;
        if(focusedCourseId && next?.pointId===node.id)return <ClassPracticeNextLinks key={course.id}
          next={next} source="archive" scope={course.classroom!.className+" · "+course.title}/>;
        const practice=course.nextPractice;
        return practice && practice.links.some(link=>link.origin.point===node.id)?
          <PracticeNextLinks source="archive" key={course.id} next={practice} scope={"自主学习 · "+course.title}/>:null;
      })}
      {learners.length ? (
        <section>
          <h3>谁已学 <PreviewBadge /></h3>
          <div className="ef-atlas-learners">
            {learners.map((learner) => <span key={learner.name} className={learner.has ? "is-yes" : ""}><i style={{ background: learner.color }} aria-hidden />{learner.name}<em>{learner.has ? "已学" : "未学"}</em></span>)}
          </div>
        </section>
      ) : null}
      {neighbours.length ? (
        <section>
          <h3>相邻学习点 · {neighbours.length}</h3>
          <div>
            {neighbours.map((item) => (
              <button type="button" key={`${item.node.id}:${item.relation}`} onClick={() => onSelectNode(item.node.id)}>
                <span style={{ background: item.node.color }} aria-hidden />
                {item.node.title}
                <em>{RELATION_LABEL[item.relation] ?? item.relation}{item.direction === "in" ? " · 指向" : " · 指向外"}</em>
                <ChevronRight size={12} aria-hidden />
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {courses.length && !focusedCourseId ? (
        <section>
          <h3>出现在课程</h3>
          <div>
            {courses.map(course=>{
              const positions=coursePreviewEnabled && onPointEntry?course.positions?.filter(place=>place.id===node.id):undefined;
              return (positions?.length?positions:[undefined]).map(place=>{
                const path=place && directoryPointPath("/courses/"+encodeURIComponent(course.id),node.id,place,course.revision);
                return <button type="button" key={path??course.id} onClick={event=>path && onPointEntry?
                  onPointEntry(path):onOpenCourse(course.id,event.currentTarget.getBoundingClientRect())}>
                  <BookOpen size={12} aria-hidden />{[course.title,courseEditionLabel(course.revision),place?.chapter,place?.lesson,
                    course.pointLabels?.get(node.id)].filter(Boolean).join(" · ")}<ArrowRight size={12} aria-hidden />
                </button>;
              });
            })}
          </div>
        </section>
      ) : null}
      <footer>
        {focusedCourseId && onOpenFocusCourse
          ? <button type="button" className="ef-ui-btn ef-ui-btn--primary ef-ui-btn--32" onClick={() => onOpenFocusCourse(node.id)}>在课程中打开<ArrowRight size={13} aria-hidden /></button>
          : <span><Lock size={11} aria-hidden />查看不会改变学习状态</span>}
      </footer>
    </aside>
  );
}
