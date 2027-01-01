import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";
import {courseEditionLabel} from "@/shared/learning/courseLocations";
import {ClassPracticeNextLinks,PracticeNextLinks} from "@/features/course/PracticeNextLinks";
import {courseStatusLabel} from "@/shared/learning/courseFrontier";
import {courseGroups} from "@/shared/learning/courseGroups";
import {classPointLabel,pointTimeLabel} from "@/features/course/classroom/courseRelease";
import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import {useStudentCourseCatalog} from "@/features/course/classroom/useStudentCourseCatalog";
import {courseEntryState,opensHere} from "@/features/course/pages/courseEntry";
import { ArrowLeft, BookOpen, ChevronRight, Lock, UserRound, X } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { Button } from "@/shared/ui/Button";
import type { MockSession } from "@/features/auth/types";
import type { MyCourseNextStep } from "./myPanelProjection";
import { coursePageHref, rightPanelParams, setCourseOrigin } from "./panelParams";
import { panelKey, type CoursePanel } from "./rightPanel";
import { useMyPanelModel } from "./useMyPanelModel";
import "./home.css";

type PanelProps = {
  session: MockSession;
  open: boolean;
  integrated?: boolean;
  loading?: boolean;
  onClose: () => void;
  onBack?: () => void;
  backLabel?: string;
  returning?: CoursePanel;
  onOpenCourse(panel: CoursePanel, origin: DOMRect): void;
};

type CourseRowProps = {
  title: string;
  groupTitle?: string;
  source: string;
  next?: string;
  note?: string;
  progress?: { learned: number; total: number; label: "必修学习点" | "全部学习点" | "已学" };
  status?: string;
  detail?: string;
  children?: ReactNode;
  target: CoursePanel;
  returning?: CoursePanel;
  onOpenCourse: PanelProps["onOpenCourse"];
};

function rowPosition(list: Element | null) {
  return { myScroll: Math.max(0, list?.scrollTop ?? 0), myPageScroll: Math.max(0, window.scrollY) };
}

function MyCourseRow(props: CourseRowProps) {
  const { title, groupTitle, source, next, note, progress, status, detail, target, returning } = props;
  const { pathname, search, hash } = useLocation();
  const selected = returning && panelKey(returning) === panelKey(target);
  function open(event: MouseEvent<HTMLElement>) {
    // A modified link click keeps the dedicated page as its native target.
    if (!opensHere(event)) return;
    event.preventDefault();
    const row = event.currentTarget;
    props.onOpenCourse({ ...target, ...rowPosition(row.closest(".ef-my-panel-body")) }, row.getBoundingClientRect());
  }
  const control = { className: "ef-my-row", "aria-current": selected, onClick: open };
  const count = progress && progress.total > 0 ? progress : undefined;
  const summary = [count && `${count.label} ${count.learned} / ${count.total}${count.label === "已学" ? " 个学习点" : ""}`, status].filter(Boolean).join(" · ");
  const content = <>
    <span className="ef-my-row-main">
      <BookOpen size={14} aria-hidden="true" />
      <span>
        {title === groupTitle ? <span className="ef-sr">{title}</span> : <strong>{title}</strong>}
        {source && <small>{source}</small>}
        {next && <small className="ef-my-course-next">下一步 · {next}</small>}
        {note && <small>{note}</small>}
        {summary && <small>{summary}</small>}
        {detail && <small>{detail}</small>}
      </span>
    </span>
    {count && <span className="ef-my-course-bar" aria-hidden="true"><i style={{ width: `${Math.round(count.learned / count.total * 100)}%` }} /></span>}
    <ChevronRight size={14} aria-hidden="true" />
  </>;

  return <div className="ef-my-entry">
    <Link {...control} to={coursePageHref(target)} state={courseEntryState("my", pathname + search + hash)}>{content}</Link>
    {props.children}
  </div>;
}

export function MyPanel({ session, open, integrated = false, loading = false, onClose, onBack, backLabel = "返回", returning, onOpenCourse }: PanelProps) {
  const { courses, inspecting } = useMyPanelModel(session);
  const { groups: classCourses, counts, error, loading: catalogLoading } = useStudentCourseCatalog(session, open);
  const ordinaryCourses = coursePreviewEnabled ? courses : courses.filter(course => !classCourses.some(group => group.courseId === course.id));
  const { pathname, search, hash } = useLocation();
  const list = useRef<HTMLDivElement>(null);
  const restored = useRef<string | undefined>(undefined);
  const pageScroll = returning?.myPageScroll;
  const restoreKey = returning && JSON.stringify([session.userId, panelKey(returning), returning.myScroll, pageScroll]);
  const scroll = returning?.myScroll ?? 0;
  const loadingRows = Boolean(catalogLoading || inspecting);
  function rowAddress(target: CoursePanel) {
    const params = rightPanelParams(new URLSearchParams(search), {kind:"my"});
    setCourseOrigin(params, { ...target, ...rowPosition(list.current) }, true);
    return pathname + "?" + params + hash;
  }
  useLayoutEffect(() => {
    const body = list.current;
    if (!restoreKey || !body) { restored.current = undefined; return; }
    if (restored.current === restoreKey) return;
    const finish = () => { restored.current = restoreKey; };
    // The selected link can arrive before other rows' progress. Focus it
    // after the close button's autofocus, before watching for user moves.
    const row = body.querySelector<HTMLAnchorElement>('a.ef-my-row[aria-current="true"]');
    if (row) {
      if (body.ownerDocument.activeElement !== row) row.focus({ preventScroll: true });
      // The narrow panel and the document have independent scroll ranges.
      // Apply each offset as soon as it fits, then settle against the full list.
      if (!loadingRows || body.scrollHeight - body.clientHeight >= scroll) body.scrollTop = scroll;
      if (!loadingRows) row.scrollIntoView({ block: "nearest" });
      const page = body.ownerDocument.scrollingElement;
      if (pageScroll !== undefined && window.scrollY !== pageScroll &&
          (!loadingRows || page && page.scrollHeight - page.clientHeight >= pageScroll)) {
        window.scrollTo({ top: pageScroll });
      }
    }
    if (loadingRows) {
      const focus = body.ownerDocument.activeElement;
      const top = body.scrollTop;
      const pageTop = window.scrollY;
      // Scroll events for our own writes can arrive after these listeners.
      const moved = () => { if (body.scrollTop !== top || window.scrollY !== pageTop) finish(); };
      body.addEventListener("scroll", moved);
      window.addEventListener("scroll", moved);
      focus?.addEventListener("blur", finish, { once: true });
      return () => {
        body.removeEventListener("scroll", moved);
        window.removeEventListener("scroll", moved);
        focus?.removeEventListener("blur", finish);
        moved();
        if (body.ownerDocument.activeElement !== focus) finish();
      };
    }
    finish();
  }, [open, restoreKey, scroll, pageScroll, loadingRows, courses, classCourses]);

  if (!open) return null;
  const grouped=courseGroups([
    ...classCourses.map(group=>({courseId:group.courseId,courseTitle:group.courseTitle,group})),
    ...ordinaryCourses.map(course=>({courseId:course.id,courseTitle:course.title,course}))
  ]);

  return <aside id="ef-my-panel" className="ef-my-panel" aria-label="我的面板" aria-modal="false" data-open="true" aria-busy={loading || loadingRows || undefined}>
    <header className="ef-my-panel-head">
      <span className="ef-my-panel-avatar" aria-hidden="true"><UserRound size={18} /></span>
      <div><h2>我的</h2><p>{session.name}</p></div>
      <div className="ef-my-panel-tools">
        {onBack ? <Button variant="ghost" size="32" icon={<ArrowLeft size={14} aria-hidden="true" />} onClick={onBack} aria-label={backLabel}>{backLabel}</Button> : null}
        <button type="button" className="ef-home-icon" autoFocus={integrated} onClick={onClose} aria-label="关闭我的面板"><X size={15} /></button>
      </div>
    </header>

    <div className="ef-my-panel-body" ref={list}>
      <section className="ef-my-section" aria-labelledby="my-courses">
        <div className="ef-my-section-head"><h3 id="my-courses"><BookOpen size={14} aria-hidden="true" />当前课程</h3>
          {!loadingRows && !error && <small>{grouped.length} 门</small>}
        </div>
        {loadingRows && <small role="status">{catalogLoading ? "正在读取班级课程…" : "正在核对课程进度与下一步…"}</small>}
        {error && <small role="alert">班级课程暂时无法读取，请稍后重试。</small>}
        {grouped.map(entry => {
          const groupTitle = entry.items.length > 1 ? entry.title : undefined;
          return <div key={entry.id} className="ef-my-group" role="group" aria-label={entry.title}>
            {groupTitle && <strong>{groupTitle}</strong>}
            {entry.items.map(item => {
              if ("group" in item) {
                const { group } = item;
                const count = counts.find(row => row.classId === group.classId && row.courseId === group.courseId && row.revision === group.revision);
                const points = count?.points;
                const status = points?.courseStatus;
                const next = points?.nextPractice;
                const single = count?.sections?.length === 1 ? count.sections[0] : undefined;
                const detail = single && points
                  ? [classPointLabel(points, single.id), pointTimeLabel(points.times?.[single.id])].filter(Boolean).join(" · ")
                  : undefined;
                const state = points && count && [
                  count.knowledgeCount === 0 && count.sections && (count.sections.length ? "仅选学" : "暂无学习内容"),
                  status && count.knowledgeCount > 0 && (status.state === "open" || !detail && status.reasons.length) && courseStatusLabel(status),
                  points.pending.length && (status ? !status.reasons.includes("issue") : !detail) && "有任务待发放",
                  points.awaitingReview?.length && (status ? !status.reasons.includes("review") : !detail) && "有实践待评价"
                ].filter(Boolean).join(" · ");
                const { courseId, classId, deliveryId, revision } = group;
                const target: CoursePanel = { kind: "class-route", courseId, classId, deliveryId, revision };
                return <MyCourseRow key={group.key} target={target}
                  returning={returning} onOpenCourse={onOpenCourse} title={group.courseTitle} groupTitle={groupTitle}
                  source={`班级课程 · ${group.className} · v${group.revision}`}
                  next={!next ? count?.sections?.find(section => section.id === points?.nextPointId)?.title : undefined}
                  progress={status ? { learned: status.completedCount, total: status.requiredCount, label: "必修学习点" }
                    : points && count ? { learned: count.learnedCount, total: count.knowledgeCount, label: "全部学习点" } : undefined}
                  status={state} detail={detail}>
                  {next && <ClassPracticeNextLinks source="my" rowAddress={() => rowAddress(target)} next={next} scope={group.className + " · " + group.courseTitle} />}
                </MyCourseRow>;
              }

              const { course } = item;
              const step = course.nextStep;
              const next = step?.nextPractice;
              const source = course.source === "personal" ? "个人课程" : course.source === "platform" ? "平台课程" : undefined;
              const selfStudy = groupTitle || (!source && course.revision) ? "自主学习" : undefined;
              const status = course.courseStatus;
              const target: CoursePanel = { kind: "route", courseId: course.id, edition: course.revision };
              return <MyCourseRow key={course.id} target={target}
                returning={returning} onOpenCourse={onOpenCourse} title={course.title} groupTitle={groupTitle}
                source={[source, selfStudy, courseEditionLabel(course.revision)].filter(Boolean).join(" · ")}
                next={step && !next ? `${nextStepKindLabel(step.kind)}：${step.title}` : undefined}
                note={course.unavailable ? "下一步暂时无法读取" : coursePreviewEnabled && step?.kind === "assignment" && !next ? "请进入课程核对版本和学习位置" : undefined}
                progress={{ learned: course.learned, total: course.total, label: status ? "必修学习点" : "已学" }}
                status={status && (!course.total || status.reasons.length > 0 || status.started) ? courseStatusLabel(status) : undefined}>
                {next && <PracticeNextLinks next={next} source="my" rowAddress={() => rowAddress(target)} scope={"自主学习 · " + course.title} />}
              </MyCourseRow>;
            })}
          </div>;
        })}
        {!grouped.length && !loadingRows && !error && <p className="ef-my-muted">还没有正在学的课程。</p>}
      </section>
    </div>

    <footer className="ef-my-panel-foot"><span><Lock size={12} aria-hidden="true" />仅自己可见</span><span>概览只读</span></footer>
  </aside>;
}

function nextStepKindLabel(kind: MyCourseNextStep["kind"]) {
  if (kind === "micro") return "小练习";
  if (kind === "material") return "资料";
  if (kind === "reading") return "阅读";
  return "实践任务";
}
