import { useLayoutEffect, useRef, type MouseEvent } from "react";
import {courseStatusLabel} from "@/shared/learning/courseFrontier";
import {courseGroups} from "@/shared/learning/courseGroups";
import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import {useStudentCourseCatalog} from "@/features/course/classroom/useStudentCourseCatalog";
import {courseEntryState,opensHere} from "@/features/course/pages/courseEntry";
import { ArrowLeft, ChevronRight, X } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { Button } from "@/shared/ui/Button";
import type { MockSession } from "@/features/auth/types";
import { coursePageHref } from "./panelParams";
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
  progress?: { learned: number; total: number; label: "必修" | "全部" | "已学" };
  status?: string;
  target: CoursePanel;
  returning?: CoursePanel;
  onOpenCourse: PanelProps["onOpenCourse"];
};

function rowPosition(list: Element | null) {
  return { myScroll: Math.max(0, list?.scrollTop ?? 0), myPageScroll: Math.max(0, window.scrollY) };
}

function MyCourseRow(props: CourseRowProps) {
  const { title, groupTitle, source, progress, status, target, returning } = props;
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
  return <div className="ef-my-entry">
    <Link {...control} to={coursePageHref(target)} state={courseEntryState("my", pathname + search + hash)}>
      <span className="ef-my-row-main">
        {title === groupTitle ? <span className="ef-sr">{title}</span> : <strong>{title}</strong>}
        <small>{[source,status].filter(Boolean).join(" · ")}</small>
      </span>
      {count && <span className="ef-my-count">{count.label} {count.learned}/{count.total}<span className="ef-sr"> 个学习点</span></span>}
      <ChevronRight size={15} aria-hidden="true" />
    </Link>
  </div>;
}

export function MyPanel({ session, open, integrated = false, loading = false, onClose, onBack, backLabel = "返回", returning, onOpenCourse }: PanelProps) {
  const { courses, inspecting } = useMyPanelModel(session);
  const { groups: classCourses, counts, error, loading: catalogLoading } = useStudentCourseCatalog(session, open);
  const ordinaryCourses = coursePreviewEnabled ? courses : courses.filter(course => !classCourses.some(group => group.courseId === course.id));
  const list = useRef<HTMLDivElement>(null);
  const restored = useRef<string | undefined>(undefined);
  const pageScroll = returning?.myPageScroll;
  const restoreKey = returning && JSON.stringify([session.userId, panelKey(returning), returning.myScroll, pageScroll]);
  const scroll = returning?.myScroll ?? 0;
  const loadingRows = Boolean(catalogLoading || inspecting);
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
      <h2 id="my-courses">我的课程</h2>
      {!loadingRows && !error && <small>{grouped.length} 门</small>}
      <div className="ef-my-panel-tools">
        {onBack ? <Button variant="ghost" size="32" icon={<ArrowLeft size={14} aria-hidden="true" />} onClick={onBack} aria-label={backLabel}>{backLabel}</Button> : null}
        <button type="button" className="ef-home-icon" autoFocus={integrated} onClick={onClose} aria-label="关闭我的面板"><X size={15} /></button>
      </div>
    </header>

    <div className="ef-my-panel-body" ref={list}>
      <section className="ef-my-section" aria-labelledby="my-courses">
        {loadingRows && <small role="status">{catalogLoading ? "正在读取班级课程…" : "正在核对课程进度…"}</small>}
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
                const state = points && count && [
                  status && status.state !== "open" && courseStatusLabel(status),
                  !status && !count.knowledgeCount && count.sections && (count.sections.length ? "仅选学" : "暂无学习内容"),
                  points.returned?.length && "待修改",
                  points.pending.length && !status?.reasons.includes("issue") && "待发放",
                  points.awaitingReview?.length && !status?.reasons.includes("review") && "待评价"
                ].filter(Boolean).join(" · ");
                const { courseId, classId, deliveryId, revision } = group;
                const target: CoursePanel = { kind: "class-route", courseId, classId, deliveryId, revision };
                return <MyCourseRow key={group.key} target={target}
                  returning={returning} onOpenCourse={onOpenCourse} title={group.courseTitle} groupTitle={groupTitle}
                  source={group.className + " · v" + revision}
                  progress={status ? { learned: status.completedCount, total: status.requiredCount, label: "必修" }
                    : points && count ? { learned: count.learnedCount, total: count.knowledgeCount, label: "全部" } : undefined}
                  status={state} />;
              }

              const { course } = item;
              const source = course.source === "personal" ? "个人课程" : "自主学习";
              const status = course.courseStatus;
              const target: CoursePanel = { kind: "route", courseId: course.id, edition: course.revision };
              return <MyCourseRow key={course.id} target={target}
                returning={returning} onOpenCourse={onOpenCourse} title={course.title} groupTitle={groupTitle}
                source={source}
                progress={{ learned: course.learned, total: course.total, label: status ? "必修" : "已学" }}
                status={course.unavailable ? "进度暂不可用" : status && status.state !== "open" ? courseStatusLabel(status) : undefined}/>;
            })}
          </div>;
        })}
        {!grouped.length && !loadingRows && !error && <p className="ef-my-muted">还没有正在学的课程。</p>}
      </section>
    </div>
  </aside>;
}
