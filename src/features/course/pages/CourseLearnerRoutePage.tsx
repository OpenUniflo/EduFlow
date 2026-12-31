import {apiRequest,ApiRequestError} from "@/shared/api/apiClient";
import { courseMicroAsset } from "@/features/course/requiredMicro";
import "../classroom/trail.css";
import { PersonalCourseWork } from "../path/PersonalCourseWork";
import { PersonalGoalRoute } from "@/features/course/path/PersonalGoalRoute";
import { Flag, Home, Target, ListTree } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { applicationServices } from "@/app/services/applicationServices";
import type { MockSession } from "@/features/auth/types";
import { userKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import { createMicroLearningNavigation } from "@/features/learning/micro/microLearning";
import type { NavigationDecision } from "@/shared/learning/navigation";
import { buildCourseHeaderModel, type CourseHeaderModel } from "./courseHeaderModel";
import { buildHomeCourseProjection, type HomeMicroAsset } from "../path/courseLearnerProjection";
import { CourseRoutePanel, type CourseRouteStepAction } from "../path/CourseRoutePanel";

const unavailable={
  loading:["正在核对课程…",""],
  missing:["没有找到这门课程","课程可能已下架、无权访问或链接不完整。"],
  empty:["当前范围暂无学习内容","请联系课程教师确认可学习的内容。"],
  invalid:["课程结构尚不完整","请联系课程教师核对课程大纲。"],
  stale:["课程目录已更新","请刷新页面重新打开课程。"],
  failed:["课程暂时无法读取","请稍后重试。"],
};

function MissingRoute({courseId}:{courseId:string}){
  const navigate=useNavigate();
  const [state,setState]=useState<keyof typeof unavailable>(courseId?"loading":"missing");
  useEffect(()=>{
    if(!courseId)return;
    const controller=new AbortController();
    const {signal}=controller;
    void apiRequest<{available:boolean}>("/api/courses?view=availability&id="+encodeURIComponent(courseId),{signal})
      .then(result=>{if(!signal.aborted)setState(result.available?"stale":"missing");})
      .catch((error:unknown)=>{
        if(signal.aborted)return;
        if(error instanceof ApiRequestError){
          if([401,403,404].includes(error.status))return setState("missing");
          if(error.status===409 && error.code==="course_structure_invalid"){
            const details=error.details as {availability?:string}|undefined;
            return setState(details?.availability==="empty"?"empty":"invalid");
          }
        }
        setState("failed");
      });
    return ()=>controller.abort();
  },[courseId]);
  const [heading,reason]=unavailable[state];
  return <section className="ef-course-route-missing" role="status"><h1>{heading}</h1>
    {reason && <p>{reason}</p>}
    <button type="button" className="ef-ui-btn ef-ui-btn--secondary" onClick={() => navigate("/")}><Home size={14} />回到首页</button>
  </section>;
}

/**
 * The default learner Course page body: a normal route document. It reads the
 * same navigation decision as Home and never mounts the three.js scene. The
 * shared CoursePageHeader owns the view switch and the back target.
 */
export function CourseLearnerRoutePage({ courseId, focusChapterId, session, onLocate, pointProgress }: {
  onLocate?(node:string,step:string):void;
  pointProgress?: CourseHeaderModel;
  courseId: string;
  focusChapterId?: string;
  session: MockSession | null;
}) {
  const navigate = useNavigate();
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const evidencePanel = useRef<HTMLDetailsElement>(null);
  const [searchParams] = useSearchParams();
  const [detailHost, setDetailHost] = useState<HTMLDivElement | null>(null);
  const [revision, setRevision] = useState(0);
  const [decision, setDecision] = useState<NavigationDecision | null>(null);
  const [decisionError, setDecisionError] = useState(false);
  const runtime = applicationServices.courseRepository.getCourse(courseId);

  useEffect(() => applicationServices.learningProgressRepository.subscribe(() => setRevision((value) => value + 1)), []);
  useEffect(() => applicationServices.userKnowledgeRepository.subscribe(() => setRevision((value) => value + 1)), []);
  useEffect(() => applicationServices.microLearningRepository.subscribe(() => setRevision((value) => value + 1)), []);
  useEffect(() => {
    if (!session || !runtime) { setDecision(null); return; }
    let live = true;
    setDecisionError(false);
    void applicationServices.learnerStateService.getNavigation(courseId)
      .then((value) => { if (live) setDecision(value); })
      .catch(() => { if (live) { setDecision(null); setDecisionError(true); } });
    return () => { live = false; };
  }, [courseId, revision, runtime, session]);

  const graph = useMemo(() => applicationServices.knowledgeRepository.getVisibleGraph(session ? userKnowledgeAccess(session.userId) : { visibleScopes: ["global"] }), [revision, session]);
  const records = useMemo(() => session ? applicationServices.userKnowledgeRepository.getUserKnowledge(session.userId) : [], [revision, session]);
  const courseState = session
    ? applicationServices.learningProgressRepository.getCourseState(session.userId, courseId)
    : { userId: "", courseId, isActive: false, assignmentStates: {}, materialStates: {}, updatedAt: "" };

  const lane=useRef<HTMLDivElement>(null);
  const focus = searchParams.get("focus");
  const anchor = searchParams.get("station") ?? searchParams.get("anchor");
  const focusNodeId = useMemo(() => {
    if (focus?.startsWith("knowledge:")) {
      const id = focus.slice("knowledge:".length);
      if (runtime?.curriculumCoverages.some((coverage) => coverage.nodeId === id)) return id;
    }
    if (anchor) return anchor;
    if (!focusChapterId || !runtime) return undefined;
    const lessonIds = new Set(runtime.lessons.filter((lesson) => lesson.chapterId === focusChapterId).map((lesson) => lesson.id));
    return runtime.curriculumCoverages.find((coverage) => lessonIds.has(coverage.lessonId))?.nodeId;
  }, [focus, focusChapterId, runtime, anchor]);

  const projection = useMemo(() => {
    if (!runtime) return null;
    const titles = new Map(graph.nodes.map((node) => [node.id, node.title]));
    return buildHomeCourseProjection({
      runtime,
      graph,
      records,
      courseState,
      decision,
      microFor: (nodeId): HomeMicroAsset | undefined => {
        const next = decision?.nextAction;
        const pathId = next?.resourceKind === "micro" && next.nodeId === nodeId ? next.resourceId : undefined;
        return courseMicroAsset(applicationServices.microLearningRepository,courseId,nodeId,pathId);
      },
      titleFor: (nodeId) => titles.get(nodeId)
    });
  }, [courseId, courseState, decision, graph, records, revision, runtime]);

  if (!runtime) return <MissingRoute key={JSON.stringify([session?.userId,courseId])} courseId={courseId}/>;

  const courseTitle = runtime.course.title;
  const authenticated = Boolean(session);

  function microButtonLabel(pathId: string) {
    const status = applicationServices.microLearningRepository.getPathProgress(pathId)?.status;
    if (status === "completed") return "复习小练习";
    if (status === "in_progress") return "继续小练习";
    return "开始小练习";
  }
  function openMicro(nodeId: string, pathId: string, returnTo: string) {
    const target = createMicroLearningNavigation(nodeId, { courseId, pathId, returnTo });
    const review = applicationServices.microLearningRepository.getPathProgress(pathId)?.status === "completed";
    navigate(target.to,
      { state: review ? {...target.state, reviewPathId: pathId} : target.state });
  }
  function openAction(action: CourseRouteStepAction) {
    const returnTo = `/courses/${encodeURIComponent(courseId)}${searchParams.toString() ? `?${searchParams.toString()}` : ""}`;
    if (action.kind === "micro" && action.pathId) {
      openMicro(action.nodeId, action.pathId, returnTo);
      return;
    }
    if (action.kind === "practice" && action.assignmentId) {
      navigate(`/courses/${encodeURIComponent(courseId)}/assignments/${encodeURIComponent(action.assignmentId)}`, { state: { returnTo } });
    }
  }

  const nextMicro = decision?.nextAction?.resourceKind === "micro" && decision.nextAction.nodeId ? applicationServices.microLearningRepository.getPath(decision.nextAction.nodeId,{courseId,mode:"learn",pathId:decision.nextAction.resourceId}) : null;
  const nextAssignment = decision?.nextAction?.resourceKind === "assignment"
    ? runtime.assignments.find(item => item.id === decision.nextAction?.resourceId)
    : null;

  const goal = decision?.personalLearning?.find(item => !item.assignmentId);
  const pendingStandards = goal?.steps.filter(step => !step.proof).length ?? 0;
  const showWork = authenticated && runtime.course.courseType === "personal";
  const summary = pointProgress ?? buildCourseHeaderModel(runtime, records);
  const returnTo = `/courses/${encodeURIComponent(courseId)}${searchParams.size ? "?" + searchParams : ""}`;
  const goalText = runtime.course.courseType === "personal" ? courseTitle : runtime.course.description;
  const personalDetails = <>
    <PersonalGoalRoute decision={decision} courseTitle={courseTitle} onGoalSaved={setDecision} />
    {showWork && <PersonalCourseWork courseId={courseId} />}
  </>;
  return <section className="ef-course-route-content" aria-label={`${courseTitle}路线`}
    onKeyDown={event => { if (overviewOpen && event.key === "Escape") setOverviewOpen(false); }}>
    {decisionError && <p className="ef-course-route-error" role="alert">下一步暂时无法读取；路线仍可按课程顺序查看。<button type="button" onClick={() => setRevision(value => value + 1)}>重试</button></p>}
    <div className="route-lane" ref={lane} onClickCapture={event => {
      if (overviewOpen && !(event.target as Element).closest(".route-index")) setOverviewOpen(false);
    }}>
      <div className="route-lane-heading">
        <h2 className="route-lane-title">学习路线</h2>
        <button type="button" className="route-index" aria-label="路线概览" aria-expanded={overviewOpen}
          onClick={() => setOverviewOpen(open => !open)}><ListTree size={16} /></button>
      </div>
      {projection ? <CourseRoutePanel
      projection={projection}
      decision={decision}
      courseTitle={courseTitle}
      showHeader={false}
      mode="page"
      detailHost={detailHost}
      microButtonLabel={microButtonLabel}
      width={740}
      onLocate={onLocate}
      focusNodeId={focusNodeId}
      onStart={openAction}
    /> : <section className="ef-course-route-empty" role="status">
      <p>{authenticated ? "正在准备你的学习路线…" : "登录后可以查看学习状态和下一步。"}</p>
      {!authenticated ? <button type="button" className="ef-ui-btn ef-ui-btn--primary" onClick={() => navigate("/login", { state: { from: window.location.pathname } })}>登录</button> : null}
    </section>}
    </div>
    <aside className="route-sidebar" aria-label="课程学习信息">
      <div className="route-detail-anchor" ref={setDetailHost} />
      <div className="route-overview" data-expanded={overviewOpen}>
      <section className="route-summary">
        <h2><Target size={17} aria-hidden="true" />{goal || showWork ? "课程目标" : "课程概览"}</h2>
        {goalText && <p className="route-goal-text">{goalText}</p>}
        <dl>
          {(!pointProgress || summary.total > 0) && <div><dt>课程学习点</dt><dd>{pointProgress
            ? `已完成 ${summary.learned} / ${summary.total}`
            : authenticated ? `${summary.learned} / ${summary.total} 已学` : `${summary.total} 个`}</dd></div>}
          {goal && goal.steps.length > 0 && <div><dt>目标标准</dt><dd>{goal.steps.filter(step => step.proof).length} / {goal.steps.length} 已证明</dd></div>}
        </dl>
        {(decision?.personalLearning?.length || showWork) ? <details ref={evidencePanel} className="route-evidence" onToggle={event => setEvidenceOpen(event.currentTarget.open)}>
          <summary>查看作品依据与路线版本</summary>
          {evidenceOpen && personalDetails}
        </details> : null}
      </section>
      {!nextMicro && !nextAssignment && goal?.current && pendingStandards > 0 && <section className="route-next">
        <h2><Flag size={16} aria-hidden="true" />下一步 · 核对学习目标</h2>
        <h3>{goal.current.title}</h3>
        <p>还有 {pendingStandards} 项标准待证明。</p>
        <button className="ef-ui-btn ef-ui-btn--primary" onClick={() => {
          const panel = evidencePanel.current;
          if (!panel) return;
          panel.open = true;
          panel.querySelector("summary")?.focus();
          panel.scrollIntoView({ block: "start", behavior: "instant" });
        }}>查看待证明标准与可用任务</button>
      </section>}
      {(nextMicro || nextAssignment) && <section className="route-next">
        <h2><Flag size={16} aria-hidden="true" />下一步 · {nextMicro ? "小练习" : "实践任务"}</h2>
        <h3>{nextMicro?.title ?? nextAssignment?.title}</h3>
        {nextMicro ? <>
          <p>{nextMicro.units.length} 个单元{nextMicro.estimatedMinutes ? ` · 约 ${nextMicro.estimatedMinutes} 分钟` : ""}</p>
          <button className="ef-ui-btn ef-ui-btn--primary" onClick={() => {
            openMicro(nextMicro.knowledgeId, nextMicro.id, returnTo);
          }}>{microButtonLabel(nextMicro.id)}</button>
        </> : nextAssignment && <>
          <p>{nextAssignment.description}</p>
          <button className="ef-ui-btn ef-ui-btn--primary" onClick={() => navigate(
            `/courses/${encodeURIComponent(courseId)}/assignments/${encodeURIComponent(nextAssignment.id)}`,
            { state: {returnTo} }
          )}>查看实践任务</button>
        </>}
      </section>}
      {projection && projection.chapters.length > 1 && <section className="route-chapter-nav">
        <h2><ListTree size={16} aria-hidden/>章节导航</h2>
        {projection.chapters.map(chapter=><button key={chapter.id} type="button" onClick={()=>{
          const marker=lane.current?.querySelector<HTMLElement>('[data-route-chapter-id="'+CSS.escape(chapter.id)+'"]');
          const scroller=marker?.closest(".ef-imm-route-view");
          if(!marker || !scroller)return;
          setOverviewOpen(false);
          scroller.scrollTo({top:scroller.scrollTop+marker.getBoundingClientRect().top-scroller.getBoundingClientRect().top-64,
            behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
        }}><b>{String(chapter.displayNumber).padStart(2,"0")}</b>{chapter.title}</button>)}
      </section>}
      </div>
    </aside>
  </section>;
}
