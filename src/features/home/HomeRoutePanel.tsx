import { directoryPointPath } from "@/shared/learning/courseLocations";
import { PersonalGoalRoute } from "@/features/course/path/PersonalGoalRoute";
import { ArrowLeft, ArrowRight, Minimize2, Route, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { animate, useReducedMotion } from "motion/react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { expandPanelFromRect, contractPanelToRect } from "@/shared/ui/panelMorph";
import { Pill } from "@/shared/ui/Pill";
import { Button } from "@/shared/ui/Button";
import { PanelActions } from "./PanelActions";
import { coursePageHref } from "./panelParams";
import { courseEntryState, opensHere, type CourseEntrySource } from "@/features/course/pages/courseEntry";
import type { NavigationDecision } from "@/shared/learning/navigation";
import type { ClassRoute } from "./useClassRoute";
import { IssuedTasks } from "@/features/course/path/StudyRoad";
import { usePointActivation } from "@/features/course/path/usePointActivation";
import { type CourseRouteMode, type CourseRouteStepAction } from "@/features/course/path/CourseRoutePanel";
import {courseStatusBadge} from "@/shared/learning/courseFrontier";
import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import { routePointId, type HomeCourseProjection } from "@/features/course/path/courseLearnerProjection";
import "./home.css";
import { OPEN_MODAL_SELECTOR } from "@/shared/ui/escapeLayer";
import { useStudyPane } from "./useStudyPane";
import { CourseStudy } from "./CourseStudy";
import { ClassStudy } from "./ClassStudy";

const ROUTE_STATUS = {
  not_started: { tone: "quiet", label: "未开始" },
  in_progress: { tone: "brand", label: "进行中" },
  completed: { tone: "ok", label: "已完成" }
} as const;

const MORPH_MS = 400;
const EASE_OUT = [0.2, 0.8, 0.2, 1] as const;

export type RouteContinuation = { title: string } & (
  | { href: string; run?(): void }
  | { href?: never; run(): void }
);

/**
 * Home's route panel. One mounted study surface lives in a portal
 * container that is moved between the side slot and a native modal dialog, so
 * switching 侧边 / 整页 never remounts the route or loses its scroll/selection.
 */
export function HomeRoutePanel({ owner, courseId, chapterId, edition, originRect, originElement, focusNodeId, courseTitle, projection, issued, error, onRetry, decision, continueAction, onGoalSaved, onClose, onBack, backLabel = "返回", entrySource = "home", entryReturnTo, onInteract, onStart, onModeChange }: {
  owner: string;
  courseId: string;
  chapterId?: string;
  edition?: string;
  originRect?: DOMRect | null;
  originElement?: HTMLElement | null;
  focusNodeId?: string;
  courseTitle: string;
  projection?: HomeCourseProjection;
  issued?: ClassRoute;
  error?: string;
  onRetry?: () => void;
  decision?: NavigationDecision | null;
  continueAction?: RouteContinuation;
  onGoalSaved?(decision: NavigationDecision): void;
  onClose(): void;
  onBack?(): void;
  backLabel?: string;
  /** Surface that owns this route panel; the expanded Course page returns there. */
  entrySource?: CourseEntrySource;
  entryReturnTo?: string;
  onInteract?(): void;
  onStart?(action: CourseRouteStepAction): void;
  onModeChange?(mode: CourseRouteMode): void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const summary = issued?.status ?? (coursePreviewEnabled ? projection?.courseStatus : undefined);
  const status = summary ? courseStatusBadge(summary) : projection && ROUTE_STATUS[projection.routeStatus];
  const subtitle = issued?.subtitle ?? (projection ? "你的学习路线 · 共 " + projection.chapters.length + " 章" : undefined);
  const available = !!(projection || issued);
  const study = !!projection || !!(issued && !issued.tasksOnly);
  const nav = useStudyPane(JSON.stringify([owner, courseId, edition ?? projection?.revision ?? decision?.courseRevision, issued && !issued.tasksOnly ? issued.grant.id : null]), !!study);
  const guardPoint = usePointActivation(nav.page?.point);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [mode, setMode] = useState<CourseRouteMode>("side");
  const [narrow, setNarrow] = useState(() => window.matchMedia("(max-width: 900px)").matches);
  const reducedMotion = Boolean(useReducedMotion());
  const sideHost = useRef<HTMLElement>(null);
  const sideSlot = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pageSlot = useRef<HTMLDivElement>(null);
  const animation = useRef<ReturnType<typeof animate> | null>(null);
  const modeOrigin = useRef<DOMRect | null>(null);
  const entered = useRef(false);
  const closing = useRef(false);
  const scrollPosition = useRef(0);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const restoreScrollPending = useRef(false);
  const [container] = useState(() => {
    const element = document.createElement("div");
    element.className = "ef-route-instance";
    element.dataset.routeInstance = "1";
    return element;
  });

  const chapterScroll = useRef<number | null>(null);
  function showGoalDetails() {
    if (detailsOpen) return;
    chapterScroll.current = container.querySelector<HTMLElement>(".ef-study-pane")?.scrollTop ?? null;
    setDetailsOpen(true);
  }
  useLayoutEffect(() => {
    if (detailsOpen || chapterScroll.current === null) return;
    const chapters = container.querySelector<HTMLElement>(".ef-study-pane");
    if (chapters) chapters.scrollTop = chapterScroll.current;
    chapterScroll.current = null;
  }, [container, detailsOpen]);

  useEffect(() => onModeChange?.(mode), [mode, onModeChange]);

  /** Capture the live rectangle and scroll offset before the old host hides. */
  const changeMode = (next: CourseRouteMode) => {
    if (next === modeRef.current) return;
    const scroller = container.querySelector<HTMLElement>(".ef-study-pane");
    if (scroller) scrollPosition.current = scroller.scrollTop;
    modeOrigin.current = container.getBoundingClientRect();
    restoreScrollPending.current = true;
    setMode(next);
  };

  useEffect(() => {
    const query = window.matchMedia("(max-width: 900px)");
    const update = () => {
      setNarrow(query.matches);
      if (query.matches) changeMode("side");
    };
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  // Open the top layer before the move so the destination rectangle is real
  // when the FLIP measures it.
  useLayoutEffect(() => {
    if (mode === "page" && dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
    if (mode !== "page" && dialogRef.current?.open) dialogRef.current.close();
  }, [mode]);

  // Move the already-mounted route; FLIP from the old visual rectangle to the
  // new one so both forms read as one object changing size.
  useLayoutEffect(() => {
    const target = mode === "page" ? pageSlot.current : sideSlot.current;
    if (!target) return;
    const from = modeOrigin.current ?? container.getBoundingClientRect();
    const scrollTop = scrollPosition.current;
    if (container.parentElement !== target) target.appendChild(container);
    modeOrigin.current = null;
    // Reparenting a scroll container can reset its offset in Chromium; keep
    // the exact reading position across the form change.
    const restoreScroll = () => {
      const next = container.querySelector<HTMLElement>(".ef-study-pane");
      if (next && next.scrollTop !== scrollTop) next.scrollTop = scrollTop;
    };
    if (restoreScrollPending.current) {
      restoreScroll();
      window.requestAnimationFrame(() => {
        if(modeRef.current !== mode || !container.isConnected)return;
        restoreScroll();
        if (mode === "side") container.querySelector<HTMLButtonElement>(".ef-object-panel-actions button")?.focus({preventScroll:true});
      });
      restoreScrollPending.current = false;
    }
    const to = container.getBoundingClientRect();
    animation.current?.cancel();
    container.style.transform = "";
    if (reducedMotion || !from.width || !from.height || !to.width || !to.height) {
      return;
    }
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    const scaleX = from.width / to.width;
    const scaleY = from.height / to.height;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(scaleX - 1) < 0.01 && Math.abs(scaleY - 1) < 0.01) return;
    container.style.transformOrigin = "top left";
    const controls = animate(container, {
      transform: [`translate(${dx}px, ${dy}px) scale(${scaleX}, ${scaleY})`, "translate(0px, 0px) scale(1, 1)"]
    }, { duration: MORPH_MS / 1000, ease: EASE_OUT });
    animation.current = controls;
    void controls.finished.catch(() => undefined).then(() => {
      if (animation.current !== controls) return;
      animation.current = null;
      container.style.transform = "";
      container.style.transformOrigin = "";
    });
  }, [container, mode, reducedMotion]);

  // The panel grows from the card/row that opened it, never from the screen
  // edge. Reduced motion opens at its final size directly.
  const measuredOrigin = () => originElement?.isConnected ? originElement.getBoundingClientRect() : originRect;
  useLayoutEffect(() => {
    if (entered.current) return;
    entered.current = true;
    // The panel is already mounted and the conversation has taken its new
    // width. Measure the card now, not at click time, so the morph starts
    // exactly where the card sits.
    if (entrySource === "my") container.querySelector<HTMLButtonElement>(".ef-home-route-panel-head button")?.focus({preventScroll:true});
    void expandPanelFromRect(container, measuredOrigin(), reducedMotion);
  }, [container, originElement, originRect, reducedMotion, entrySource]);

  const closeWithMorph = useCallback(async () => {
    if (closing.current) return;
    closing.current = true;
    await contractPanelToRect(container, measuredOrigin(), reducedMotion);
    onClose();
  }, [container, onClose, originElement, originRect, reducedMotion]);

  // 放大 stays inside Home as the panel's page form; entering the Course page
  // is an explicit, separate action.
  const returnTo = entryReturnTo ?? location.pathname + location.search + location.hash;
  const pageState = { ...courseEntryState(entrySource, returnTo), returnTo };
  const routeHref = (href:string) => href+(href.includes("?")?"&":"?")+"view=route";
  const courseHref = issued?.tasksOnly ? issued.href : routeHref(issued?.href ?? coursePageHref({ courseId, chapterId, edition }));
  function selectedPointHref(){
    if(!nav.page)return;
    if(issued)return !issued.tasksOnly && issued.steps.find(step=>step.id===nav.page?.point)?.href;
    if(!projection || !coursePreviewEnabled)return;
    for(const chapter of projection.chapters){
      const node=chapter.nodeIds.find(id=>routePointId(projection.chapters,chapter,id)===nav.page?.point);
      if(node)return directoryPointPath(coursePageHref({courseId,chapterId}),node,{chapterId:chapter.id},edition ?? projection.revision);
    }
  }
  const focusedHref=selectedPointHref();
  const enterCourse = available
    ? <Link className={`ef-ui-btn ef-ui-btn--${mode === "page" ? "ghost" : "primary"} ef-ui-btn--32`} to={courseHref} state={pageState}>
      <ArrowRight size={14} aria-hidden="true" />进入课程
    </Link>
    : <Button variant="ghost" size="32" disabled icon={<ArrowRight size={14} aria-hidden="true" />}>进入课程</Button>;

  // The side panel owns its close so it contracts back before unmount. Page
  // mode keeps its existing Esc-to-side behaviour.
  useEffect(() => {
    if (mode === "page") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector(OPEN_MODAL_SELECTOR)) return;
      if (container.querySelector(".me-companion.open")) {
        event.preventDefault();
        event.stopPropagation();
        window.dispatchEvent(new Event("eduflow:assistant-close"));
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (detailsOpen) setDetailsOpen(false);
      else if (study) nav.backOr(closeWithMorph);
      else void closeWithMorph();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [closeWithMorph, mode, nav, study, container, detailsOpen]);

  // Esc in page form returns to the side form; the global Home listener must
  // not close the whole route.
  useEffect(() => {
    if (mode !== "page") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented ||
          [...document.querySelectorAll(OPEN_MODAL_SELECTOR)].some(el => el !== dialogRef.current)) return;
      event.preventDefault();
      event.stopPropagation();
      changeMode("side");
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [mode]);

  useEffect(() => () => { animation.current?.cancel(); }, []);

  return <>
    <aside ref={sideHost} className="ef-home-route-panel-host" aria-label="完整路线" hidden={mode === "page"}>
      <div ref={sideSlot} className="ef-route-slot" />
    </aside>
    <dialog
      ref={dialogRef}
      className="ef-home-route-page"
      aria-label="完整路线"
      onCancel={(event) => { event.preventDefault(); changeMode("side"); }}
      onClick={(event) => { if (event.target === event.currentTarget) changeMode("side"); }}
    >
      <div ref={pageSlot} className="ef-route-page-slot" />
    </dialog>
    {createPortal(<section className="ef-home-route-panel" data-at={mode} data-course-id={courseId} aria-label="课程路线" onPointerDown={event => { if (opensHere(event)) onInteract?.(); }}>
      {study ? <div className="ef-study">
        <header className="ef-home-route-panel-head ef-study-head">
          {(nav.page || detailsOpen || onBack) && <button type="button" className="ef-home-icon"
            aria-label={detailsOpen ? "返回路线" : nav.page ? nav.page.fromPoint ? "返回学习点" : "返回路线" : backLabel}
            onClick={detailsOpen ? ()=>setDetailsOpen(false) : ()=>nav.backOr(onBack)}><ArrowLeft size={17}/></button>}
          <div className="ef-home-route-panel-title">
            <h2>{detailsOpen ? "学习目标与证明" : nav.page ? nav.page.activity === "task" ? "实践任务" :
              nav.page.activity === "exercise" ? "小练习" : "学习路线" : courseTitle}</h2>
            {!nav.page && !detailsOpen && <span className="ef-home-route-panel-subtitle">{[
              issued && !issued.tasksOnly ? issued.grant.className+" · v"+issued.grant.revision : subtitle,
              summary?.requiredCount ? "必修 "+summary.completedCount+"/"+summary.requiredCount : status?.label
            ].filter(Boolean).join(" · ")}</span>}
          </div>
          {!nav.page?.activity && (focusedHref ?
            <Link className="ef-ui-btn ef-ui-btn--ghost ef-ui-btn--32" to={routeHref(focusedHref)} state={pageState}>进入课程<ArrowRight size={14}/></Link> : enterCourse)}
          {!narrow && (mode === "side" ?
            <PanelActions iconOnly expand={{ kind: "in-place", onOpen: () => changeMode("page") }} variant="secondary" /> :
            <button type="button" className="ef-home-icon" aria-label="缩小" onClick={()=>changeMode("side")}><Minimize2 size={16}/></button>)}
          <button type="button" className="ef-home-icon" onClick={()=>void closeWithMorph()} aria-label="关闭路线面板"><X size={17}/></button>
        </header>
        {detailsOpen && decision && <div className="ef-route-details">
          <PersonalGoalRoute decision={decision} courseTitle={courseTitle} onGoalSaved={onGoalSaved}/>
        </div>}
        <div key={nav.key} ref={nav.pane} tabIndex={-1} className="ef-study-pane" hidden={detailsOpen} data-activity={nav.page?.activity} onClickCapture={guardPoint}>
          {!nav.page && !!decision?.personalLearning?.length && <Button variant="ghost" onClick={showGoalDetails}>学习目标与证明</Button>}
          {issued && !issued.tasksOnly ? <ClassStudy route={issued} owner={owner} nav={nav}/> : projection && onStart ?
            <CourseStudy owner={owner} projection={projection} decision={decision} nav={nav} continuation={continueAction} focusNodeId={focusNodeId} onStart={onStart}/> : null}
        </div>
      </div> : <>
      <header className="ef-home-route-panel-head">
        {onBack ? <Button variant="ghost" size="32" icon={<ArrowLeft size={14} aria-hidden="true" />} onClick={onBack} aria-label={backLabel}>{backLabel}</Button> : null}
        <span className="ef-home-route-panel-icon" aria-hidden="true"><Route size={16} /></span>
        <div className="ef-home-route-panel-title">
          {subtitle && <span className="ef-home-route-panel-subtitle" title={subtitle}>{subtitle}</span>}
          <h2>{courseTitle}</h2>
        </div>
        {status && <Pill tone={status.tone} dot>{status.label}</Pill>}
        <div className="ef-home-route-panel-tools">
          {mode === "page" ? enterCourse : null}
          <button type="button" className="ef-home-icon" onClick={() => void closeWithMorph()} aria-label="关闭路线面板"><X size={16} /></button>
        </div>
      </header>
      <div className="ef-home-route-panel-body" hidden={detailsOpen}>
        {issued?.tasksOnly ? <IssuedTasks items={issued.steps} checking={issued.checking} open={id=>{
          const task=issued.steps.find(step=>step.deliveryId===id);
          if(task && !issued.checking) navigate(task.href,{state:pageState});
        }}/> : <p role={error ? "alert" : "status"}>{error ?? "正在读取课程…"}
          {error && onRetry && <Button variant="ghost" size="32" onClick={onRetry}>重试</Button>}
        </p>}
      </div>
      <footer className="ef-home-route-panel-foot">
        {decision?.adoptedStudyPlan && <span>个人路线 V{decision.adoptedStudyPlan.version}</span>}
        {available && <div className="ef-home-route-panel-actions">
          <PanelActions expand={{ kind: "in-place", onOpen: () => changeMode("page") }} variant="secondary" />
          {mode === "side" ? enterCourse : null}
        </div>}
      </footer>
      </>}
    </section>, container)}
  </>;
}
