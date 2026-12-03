import { PersonalCourseWork } from "../path/PersonalCourseWork";
import { PersonalGoalRoute } from "@/features/course/path/PersonalGoalRoute";
import { Flag, Home, Target } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { applicationServices } from "@/app/services/applicationServices";
import type { MockSession } from "@/features/auth/types";
import { userKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import { createMicroLearningNavigation } from "@/features/learning/micro/microLearning";
import type { NavigationDecision } from "@/shared/learning/navigation";
import { buildCourseHeaderModel } from "./courseHeaderModel";
import { buildHomeCourseProjection, type HomeMicroAsset } from "../path/courseLearnerProjection";
import { CourseRoutePanel, type CourseRouteStepAction } from "../path/CourseRoutePanel";

/**
 * The default learner Course page body: a normal route document. It reads the
 * same navigation decision as Home and never mounts the three.js scene. The
 * shared CoursePageHeader owns the view switch and the back target.
 */
export function CourseLearnerRoutePage({ courseId, focusChapterId, session }: {
  courseId: string;
  focusChapterId?: string;
  session: MockSession | null;
}) {
  const navigate = useNavigate();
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
    if (!session) { setDecision(null); return; }
    let live = true;
    setDecisionError(false);
    void applicationServices.learnerStateService.getNavigation(courseId)
      .then((value) => { if (live) setDecision(value); })
      .catch(() => { if (live) { setDecision(null); setDecisionError(true); } });
    return () => { live = false; };
  }, [courseId, revision, session]);

  const graph = useMemo(() => applicationServices.knowledgeRepository.getVisibleGraph(session ? userKnowledgeAccess(session.userId) : { visibleScopes: ["global"] }), [revision, session]);
  const records = useMemo(() => session ? applicationServices.userKnowledgeRepository.getUserKnowledge(session.userId) : [], [revision, session]);
  const courseState = session
    ? applicationServices.learningProgressRepository.getCourseState(session.userId, courseId)
    : { userId: "", courseId, isActive: false, assignmentStates: {}, materialStates: {}, updatedAt: "" };

  const focus = searchParams.get("focus");
  const focusNodeId = useMemo(() => {
    if (focus?.startsWith("knowledge:")) {
      const id = focus.slice("knowledge:".length);
      if (runtime?.curriculumCoverages.some((coverage) => coverage.nodeId === id)) return id;
    }
    if (!focusChapterId || !runtime) return undefined;
    const lessonIds = new Set(runtime.lessons.filter((lesson) => lesson.chapterId === focusChapterId).map((lesson) => lesson.id));
    return runtime.curriculumCoverages.find((coverage) => lessonIds.has(coverage.lessonId))?.nodeId;
  }, [focus, focusChapterId, runtime]);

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
        const path = applicationServices.microLearningRepository.getPath(nodeId, { courseId, mode: "learn", pathId });
        return path ? { pathId: path.id, title: path.title, estimatedMinutes: path.estimatedMinutes } : undefined;
      },
      titleFor: (nodeId) => titles.get(nodeId)
    });
  }, [courseId, courseState, decision, graph, records, revision, runtime]);

  if (!runtime) return <section className="ef-course-route-missing" role="status"><h1>没有找到这门课程</h1><p>课程可能已下架，或链接不完整。</p><button type="button" className="ef-ui-btn ef-ui-btn--secondary" onClick={() => navigate("/")}><Home size={14} />回到首页</button></section>;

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
  const summary = buildCourseHeaderModel(runtime, records);
  const returnTo = `/courses/${encodeURIComponent(courseId)}${searchParams.size ? "?" + searchParams : ""}`;
  const goalText = runtime.course.courseType === "personal" ? courseTitle : runtime.course.description;
  const personalDetails = <>
    <PersonalGoalRoute decision={decision} courseTitle={courseTitle} onGoalSaved={setDecision} />
    {showWork && <PersonalCourseWork courseId={courseId} />}
  </>;
  return <section className="ef-course-route-content" aria-label={`${courseTitle}路线`}>
    {decisionError && <p className="ef-course-route-error" role="alert">下一步暂时无法读取；路线仍可按课程顺序查看。<button type="button" onClick={() => setRevision(value => value + 1)}>重试</button></p>}
    <div className="route-lane">
      <h2 className="route-lane-title">学习路线</h2>
      {projection ? <CourseRoutePanel
      projection={projection}
      decision={decision}
      courseTitle={courseTitle}
      showHeader={false}
      mode="page"
      detailHost={detailHost}
      microButtonLabel={microButtonLabel}
      focusNodeId={focusNodeId}
      onStart={openAction}
    /> : <section className="ef-course-route-empty" role="status">
      <p>{authenticated ? "正在准备你的学习路线…" : "登录后可以查看学习状态和下一步。"}</p>
      {!authenticated ? <button type="button" className="ef-ui-btn ef-ui-btn--primary" onClick={() => navigate("/login", { state: { from: window.location.pathname } })}>登录</button> : null}
    </section>}
    </div>
    <aside className="route-sidebar" aria-label="课程学习信息">
      <div className="route-detail-anchor" ref={setDetailHost} />
      <div className="route-overview">
      <section className="route-summary">
        <h2><Target size={17} aria-hidden="true" />{goal || showWork ? "课程目标" : "课程概览"}</h2>
        {goalText && <p className="route-goal-text">{goalText}</p>}
        <dl>
          <div><dt>课程知识点</dt><dd>{authenticated ? `${summary.learned} / ${summary.total} 已学` : `${summary.total} 个`}</dd></div>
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
        <h2><Flag size={16} aria-hidden="true" />下一步 · {nextMicro ? "小练习" : "动手任务"}</h2>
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
      </div>
    </aside>
  </section>;
}
