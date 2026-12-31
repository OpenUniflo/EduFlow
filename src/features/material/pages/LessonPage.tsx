import { Button } from "@/shared/ui/Button";
import { ApiRequestError } from "@/shared/api/apiClient";
import { useLearningReturn } from "@/features/learning/progress/useLearningReturn";
import { canPersistReading, readingFailure, scheduleReadingSave } from "./readingPersistence";
import { resolveMicroLearningReturnTarget } from "@/features/learning/micro/microLearning";
import { practiceDestination } from "@/shared/learning/practiceLink";
import { ArrowLeft, ArrowRight, Check, Send, X } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { MockSession } from "@/features/auth/types";
import { matchesPublishedEdition, type CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { verifyMaterialVisit, type MaterialVisit } from "../ApiMaterialStorageService";
import { useDomainGovernance } from "@/features/knowledge/domain/domainStore";
import { globalKnowledgeAccess, userKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import { buildKnowledgeAssignmentContexts, buildMaterialKnowledgeContext, buildMaterialKnowledgeRoles, buildMaterialSegmentProjection, getCourseMaterial } from "@/features/material/materialProjection";
import { MaterialControls } from "@/features/material/reader/MaterialControls";
import { MaterialKnowledgeContext } from "@/features/material/reader/MaterialKnowledgeContext";
import { createMaterialKnowledgeContextState, reduceMaterialKnowledgeContextState, resolveEffectiveKnowledgeId } from "@/features/material/reader/materialKnowledgeContextState";
import { MaterialOutline } from "@/features/material/reader/MaterialOutline";
import { MaterialRenderer } from "@/features/material/reader/MaterialRenderer";
import { useMaterialReaderState } from "@/features/material/reader/useMaterialReaderState";
import { updateMaterialReadingState, useOptionalUserCourseState } from "@/features/learning/progress/progressService";
import { applicationServices, captureLearnerSession, refreshCourseActivity } from "@/app/services/applicationServices";
import { observedActivity } from "@/features/learning/progress/courseActivity";
import type { Material, UserCourseState, UserMaterialState } from "@/features/course/types";
import { sortMaterialSegments } from "@/features/material/materialOrdering";
import { canDesignCourse } from "@/features/auth/capabilities";
import type { LessonAssistantProvider, LessonAssistantResult } from "@/features/material/lessonAssistant";
import { ExperienceModeToggle } from "@/shared/components/ExperienceModeToggle";
import { applyCourseAuthoringDraft, createEditableKnowledgeRepository, type CourseAuthoringDraftState } from "@/features/course/authoring/courseAuthoringDraft";
import { EduFlowAssistant } from "@/features/assistant/components/EduFlowAssistant";
import { selectPrimaryCurriculumCoverage } from "@/features/course/curriculum/curriculumOrdering";
import { materialSegmentCountLabel, materialTypeLabel } from "@/shared/learning/materialPresentation";

const PERSIST_DELAY_MS = 350;

function useReaderReturn() {
  const { courseId = "" } = useParams();
  const { state } = useLocation();
  const source = resolveMicroLearningReturnTarget(state, courseId);
  const direct = state?.returnTo !== source;
  const back = useLearningReturn(direct ? `/courses/${encodeURIComponent(courseId)}?view=course` : source);
  return {back, backLabel: direct ? "返回课程树" : "返回学习来源"};
}

function MaterialReaderShell({ runtime, material, visit, userState, savedState, session, lessonAssistantProvider, onLogout, draftState }: {
  runtime: CourseRuntimeData;
  material: Material;
  visit?: MaterialVisit;
  userState?: UserCourseState;
  savedState?: UserMaterialState;
  session: MockSession | null;
  lessonAssistantProvider?: LessonAssistantProvider;
  onLogout(): void;
  draftState?: CourseAuthoringDraftState | null;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { back, backLabel } = useReaderReturn();
  const [searchParams, setSearchParams] = useSearchParams();
  const governance = useDomainGovernance();
  const requestedSegmentId = searchParams.get("segment");
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [activeAssignmentId, setActiveAssignmentId] = useState<string | null>(null);
  const taskTitle = useId();
  const taskDialog = useRef<HTMLDialogElement>(null);
  const [dialogHost, setDialogHost] = useState<HTMLDivElement | null>(null);
  const [experience, setExperience] = useState<"learn" | "design">(() => searchParams.get("experience") === "design" && canDesignCourse(session) ? "design" : "learn");
  const [draftSegments, setDraftSegments] = useState(material.segments);
  const [undoSegments, setUndoSegments] = useState(material.segments);
  const [assistantNote, setAssistantNote] = useState("我会根据当前内容段、学习点与学习模式提供帮助。");
  const [assistantInput, setAssistantInput] = useState("");
  const [assistantPreview, setAssistantPreview] = useState<LessonAssistantResult | null>(null);
  const renderedMaterial = useMemo(() => ({ ...material, segments: draftSegments }), [draftSegments, material]);
  const [visiblePdfSegment, setVisiblePdfSegment] = useState<string>();
  const [readingProblem, setReadingProblem] = useState<ReturnType<typeof readingFailure>>();
  const [retryReading, setRetryReading] = useState(0);
  const [merge, setMerge] = useState<{ version: string; active: boolean }>();
  const readingVisit = useRef({
    activityVersion: typeof location.state?.activityVersion === "string"
      ? location.state.activityVersion : observedActivity(userState),
    segmentCount: material.segments.length,
  });
  const mergeCheck = useRef(0);
  useLayoutEffect(() => () => { mergeCheck.current++; }, []);

  async function checkProgress() {
    if (!session) return;
    const current = captureLearnerSession(session.userId);
    const check = ++mergeCheck.current;
    try {
      await refreshCourseActivity(session.userId);
      if (current() && check === mergeCheck.current) {
        const state = applicationServices.learningProgressRepository.getCourseState(session.userId, runtime.course.id);
        setMerge({ version: observedActivity(state), active: state.isActive });
      }
    } catch {
      if (current() && check === mergeCheck.current) setReadingProblem({
        message: "暂时无法核对阅读进度，本页记录已保留。", retry: false, conflict: true,
      });
    }
  }
  const viewedSegmentIdsRef = useRef(new Set(savedState?.viewedSegmentIds ?? savedState?.completedSegmentIds ?? []));

  const replaceSegmentQuery = useCallback((segmentId: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("segment", segmentId);
    setSearchParams(next, { replace: true, state: location.state });
  }, [location.state, searchParams, setSearchParams]);

  const reader = useMaterialReaderState({ material: renderedMaterial, requestedSegmentId, recentSegmentId: savedState?.recentSegmentId, onReplaceSegment: replaceSegmentQuery });
  const access = useMemo(() => session ? userKnowledgeAccess(session.userId) : globalKnowledgeAccess, [session]);
  const editableKnowledgeRepository=useMemo(()=>draftState ? createEditableKnowledgeRepository(applicationServices.knowledgeRepository,draftState) : applicationServices.knowledgeRepository,[draftState]);
  const projection = useMemo(() => buildMaterialSegmentProjection(runtime, material, reader.activeSegmentId, userState, editableKnowledgeRepository, access, governance), [access, editableKnowledgeRepository, governance, material, reader.activeSegmentId, runtime, userState]);
  const currentPagePrimaryKnowledgeId = projection?.knowledgeContexts[0]?.nodeId ?? null;
  const [knowledgeContextState, dispatchKnowledgeContext] = useReducer(reduceMaterialKnowledgeContextState, currentPagePrimaryKnowledgeId, createMaterialKnowledgeContextState);
  const effectiveKnowledgeId = resolveEffectiveKnowledgeId(knowledgeContextState, currentPagePrimaryKnowledgeId);
  const effectiveKnowledge = useMemo(() => {
    if (!effectiveKnowledgeId) return null;
    const roles = knowledgeContextState.pinnedKnowledgeId
      ? buildMaterialKnowledgeRoles(runtime, material.id, effectiveKnowledgeId)
      : projection?.knowledgeContexts.find((context) => context.nodeId === effectiveKnowledgeId)?.roles ?? [];
    return buildMaterialKnowledgeContext(effectiveKnowledgeId, roles, editableKnowledgeRepository, access, governance);
  }, [access, editableKnowledgeRepository, effectiveKnowledgeId, governance, knowledgeContextState.pinnedKnowledgeId, material.id, projection, runtime]);
  const knowledgeAssignmentContexts = useMemo(() => buildKnowledgeAssignmentContexts(runtime, effectiveKnowledgeId, userState), [effectiveKnowledgeId, runtime, userState]);
  const activeAssignment = knowledgeAssignmentContexts.find((context) => context.assignmentId === activeAssignmentId) ?? null;
  useLayoutEffect(() => {
    const dialog = taskDialog.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [activeAssignment?.assignment.id]);

  function closeTask() {
    taskDialog.current?.close();
    setActiveAssignmentId(null);
  }

  const orderedSegments = useMemo(() => sortMaterialSegments(renderedMaterial), [renderedMaterial]);
  const activeIndex = orderedSegments.findIndex((segment) => segment.id === reader.activeSegmentId);
  const contextualCoverage = selectPrimaryCurriculumCoverage(
    runtime.curriculumCoverages.filter((coverage) => coverage.nodeId === currentPagePrimaryKnowledgeId),
    runtime.lessons
  );
  const lesson = runtime.lessons.find((item) => item.id === contextualCoverage?.lessonId);

  useEffect(() => {
    viewedSegmentIdsRef.current = new Set(savedState?.viewedSegmentIds ?? savedState?.completedSegmentIds ?? []);
  }, [material.id]);

  useEffect(() => {
    dispatchKnowledgeContext({ type: "page-change", currentPagePrimaryKnowledgeId });
  }, [currentPagePrimaryKnowledgeId, reader.activeSegmentId]);

  useEffect(() => {
    if (!session || !reader.activeSegmentId ||
        !canPersistReading(runtime.course.lifecycle, experience, Boolean(draftState), material.id)) return;
    if (material.type === "pdf" && visiblePdfSegment !== reader.activeSegmentId) return;
    viewedSegmentIdsRef.current.add(reader.activeSegmentId);
    const current = captureLearnerSession(session.userId);
    let live = true;
    const cancel = scheduleReadingSave(() => {
      if (!live || !current()) return;
      const viewedSegmentIds = orderedSegments.map((segment) => segment.id).filter((id) => viewedSegmentIdsRef.current.has(id));
      updateMaterialReadingState(session.userId, runtime.course.id, lesson?.id, material.id, {
        recentSegmentId: reader.activeSegmentId,
        viewedSegmentIds,
        progress: Math.round((viewedSegmentIds.length / Math.max(1, material.segments.length)) * 100)
      }, {
        revision: runtime.revision, visit: readingVisit.current,
        report(error) {
          if (!live || !current()) return;
          if (!error) { mergeCheck.current++; setMerge(undefined); }
          setReadingProblem(error ? readingFailure(error, "read") : undefined);
        },
      });
    }, PERSIST_DELAY_MS);
    return () => { live = false; cancel(); };
  }, [draftState, experience, lesson, material, orderedSegments, reader.activeSegmentId, runtime.course.id, runtime.course.lifecycle, runtime.revision, session, visiblePdfSegment, retryReading]);

  useEffect(() => {
    if (activeAssignmentId && !knowledgeAssignmentContexts.some((context) => context.assignmentId === activeAssignmentId)) setActiveAssignmentId(null);
  }, [activeAssignmentId, knowledgeAssignmentContexts]);

  const previous = orderedSegments[activeIndex - 1];
  const next = orderedSegments[activeIndex + 1];
  function applyAssistantPreview() {
    if (!assistantPreview?.mutation) return;
    setUndoSegments(draftSegments);
    setDraftSegments((items) => [...items, { ...assistantPreview.mutation!.segment, id:`${assistantPreview.mutation!.segment.id}-${Date.now()}`, order:items.length+1 }]);
    setAssistantNote("修改已应用到当前 session 的 Lesson draft。切回学习模式仍然可见。");
    setAssistantPreview(null);
  }

  const lessonAssistantActions = lessonAssistantProvider?.listActions(material) ?? [];
  const designEnabled = experience === "design" && canDesignCourse(session);
  const readingPublished = !visit?.design && canPersistReading(runtime.course.lifecycle, experience, Boolean(draftState), material.id);
  const assistantContext = session ? {workspace:"material" as const,experienceMode:experience,userRole:session.role,capabilities:session.capabilities,courseId:runtime.course.id,lessonId:lesson?.id,materialId:material.id,segmentId:reader.activeSegmentId,knowledgeId:effectiveKnowledgeId??undefined,
    ...(activeAssignment ? {
      assignmentId: activeAssignment.assignment.id,
      revision: readingPublished ? visit?.edition : undefined,
    } : {}),
  } : undefined;

  return <main className={`atlas-lesson-page material-reader-current ${leftCollapsed ? "left-collapsed" : ""} ${rightCollapsed ? "right-collapsed" : ""}`} data-experience={experience}>

    <header className="atlas-lesson-header">
      <div className="atlas-lesson-header-left"><button className="atlas-lesson-back" onClick={back}
        aria-label={backLabel}><ArrowLeft size={16} /></button><div className="atlas-lesson-breadcrumb">
        <button onClick={back} aria-label={backLabel + " · " + runtime.course.title}>{runtime.course.title}</button><span>/</span><span>{lesson?.title ?? material.title}</span></div></div>
      <div className="atlas-lesson-title"><strong>{material.title}</strong><small>{materialTypeLabel(material.type)} · {materialSegmentCountLabel(material.type, draftSegments.length)} · {material.duration ?? "自定进度"}</small></div>
      {canDesignCourse(session) ? <ExperienceModeToggle value={experience} onChange={setExperience} /> : null}
    </header>

    <div className="atlas-lesson-body">
      {readingProblem && <div role="alert" className="atlas-reading-problem">
        <span>{readingProblem.message}</span>
        {readingProblem.conflict
          ? merge ? <button type="button" onClick={() => {
            readingVisit.current.activityVersion = merge.version;
            setMerge(undefined);
            setRetryReading(value => value + 1);
          }}>{merge.active ? "合并已读记录并保存当前位置" : "重新加入并保存当前位置"}</button>
          : <button type="button" onClick={() => void checkProgress()}>核对最新进度</button>
          : readingProblem.retry
          ? <button type="button" onClick={() => setRetryReading(value => value + 1)}>重试保存</button>
          : <button type="button" onClick={back}>{backLabel}</button>}
      </div>}
      <MaterialOutline material={renderedMaterial} activeSegmentId={reader.activeSegmentId} collapsed={leftCollapsed} onToggle={() => setLeftCollapsed((value) => !value)} onSelect={(segmentId) => reader.navigateToSegment(segmentId, "outline", "smooth")} />
      <MaterialRenderer visit={visit} onViewedSegment={setVisiblePdfSegment} material={renderedMaterial} activeSegmentId={reader.activeSegmentId} zoom={zoom} navigationRequest={reader.navigationRequest} onVisibleSegmentChange={reader.observeSegment} onNavigationSettled={reader.settleNavigation} />
      <MaterialKnowledgeContext projection={projection} selectedKnowledgeId={knowledgeContextState.selectedKnowledgeId} pinnedKnowledgeId={knowledgeContextState.pinnedKnowledgeId} effectiveKnowledge={effectiveKnowledge} knowledgeAssignmentContexts={knowledgeAssignmentContexts} collapsed={rightCollapsed} onToggle={() => setRightCollapsed((value) => !value)} onSelect={(nodeId) => dispatchKnowledgeContext({ type: "select", nodeId })} onTogglePin={() => dispatchKnowledgeContext(knowledgeContextState.pinnedKnowledgeId ? { type: "unpin", currentPagePrimaryKnowledgeId } : { type: "pin" })} onAssignment={setActiveAssignmentId} />
    </div>
    <MaterialControls current={activeIndex + 1} total={draftSegments.length} zoom={zoom} onZoom={setZoom} onFit={() => setZoom(1)} onPrevious={() => previous && reader.navigateToSegment(previous.id, "previous", "smooth")} onNext={() => next && reader.navigateToSegment(next.id, "next", "smooth")} />
    <EduFlowAssistant className="lesson-design-assistant" dialogHost={activeAssignment ? dialogHost : null} context={assistantContext} locked={!session} contextLabel={activeAssignment?.assignment.title ?? effectiveKnowledge?.title ?? material.title}>{designEnabled?<><p className="lesson-assistant-note">{assistantNote}</p><div className="course-design-assistant-actions">{lessonAssistantProvider?lessonAssistantActions.map((action)=><button key={action.id} onClick={()=>{const result=lessonAssistantProvider.resolveAction(material,action.id);setAssistantPreview(result);setAssistantNote(result.message);}}>{action.label}</button>):null}</div>{assistantPreview?.mutation?<div className="lesson-assistant-preview"><strong>修改预览</strong><span>{assistantPreview.mutation.segment.title}</span><p>{assistantPreview.mutation.segment.content?.lead}</p><button onClick={applyAssistantPreview}>应用修改</button></div>:null}{lessonAssistantProvider?<><div className="course-design-assistant-input"><input value={assistantInput} onChange={(event)=>setAssistantInput(event.target.value)} onKeyDown={(event)=>{if(event.key==="Enter"&&assistantInput.trim()){const result=lessonAssistantProvider.resolveText(material,assistantInput);setAssistantPreview(result);setAssistantNote(result.message);}}} placeholder="描述你想怎样修改课件…"/><button onClick={()=>{if(!assistantInput.trim())return;const result=lessonAssistantProvider.resolveText(material,assistantInput);setAssistantPreview(result);setAssistantNote(result.message);}} aria-label="发送课件修改要求"><Send size={15}/></button></div><button className="lesson-assistant-undo" onClick={()=>{setDraftSegments(undoSegments);setAssistantNote("已撤销本次修改。");setAssistantPreview(null);}}>撤销本次修改</button><small className="lesson-assistant-footnote">专用设计助手 · 预览 / 校验 / 应用 / 撤销</small></>:null}</>:undefined}</EduFlowAssistant>

    {activeAssignment ? <dialog className="atlas-workflow-modal" ref={taskDialog} aria-labelledby={taskTitle}
      onCancel={event => { event.preventDefault(); closeTask(); }}
      onClick={event => { if (event.target === event.currentTarget) closeTask(); }}>
      <article className="atlas-workflow-modal-card glass-v2">
        <button type="button" className="atlas-modal-close" onClick={closeTask} aria-label="关闭实践任务详情"><X size={17} /></button>
        <span className="atlas-kicker">实践任务</span>
        <h2 id={taskTitle}>{activeAssignment.assignment.title}</h2>
        <p>{activeAssignment.assignment.description}</p>
        {activeAssignment.assignment.inheritedOutputs?.length ? <section>
          <h3>已继承成果</h3>
          {activeAssignment.assignment.inheritedOutputs.map(item => <div key={item}><Check size={13}/>{item}</div>)}
        </section> : null}
        <section><h3>任务要求</h3>
          {activeAssignment.assignment.requirements.map(requirement => <div key={requirement}><Check size={13}/>{requirement}</div>)}
        </section>
        <section><h3>预期成果</h3><p>{activeAssignment.assignment.expectedOutput}</p></section>
        <div className="atlas-modal-actions">
          <button type="button" className="atlas-secondary" onClick={closeTask}>关闭</button>
          {readingPublished && <button type="button" className="atlas-primary" onClick={() => {
            const params = new URLSearchParams(searchParams);
            params.set("segment", reader.activeSegmentId);
            if (visit) params.set("edition", visit.edition);
            const destination = practiceDestination({ kind: "platform", courseId: runtime.course.id,
              assignmentId: activeAssignment.assignment.id, revision: visit?.edition });
            navigate(destination, { state: {
              returnTo: location.pathname + "?" + params + location.hash,
              returnState: {
                returnTo: location.state?.returnTo, returnState: location.state?.returnState,
                readingOwner: session?.userId, activityVersion: readingVisit.current.activityVersion
              }
            } });
          }}>进入实践任务 <ArrowRight size={15} /></button>}
        </div>
      </article>
      <div ref={setDialogHost} className="atlas-task-assistant-host"/>
    </dialog> : null}
  </main>;
}

type LessonPageProps = { session: MockSession | null; onLogout: () => void; lessonAssistantProvider?: LessonAssistantProvider };

function MaterialUnavailable({retry}: {retry?: () => void}) {
  const { back, backLabel } = useReaderReturn();
  return <main className="atlas-lesson-page material-reader-current">
    <section className="atlas-empty-state">
      <h1>{retry ? "课件暂时无法加载" : "无法打开课件"}</h1>
      <p role="alert">{retry ? "未能核对课件版本，请检查网络后重试。" : "课件或指定的课程版本不可访问，请重新选择。"}</p>
      <Button icon={<ArrowLeft size={16} />} onClick={back}>{backLabel}</Button>
      {retry && <Button variant="primary" onClick={retry}>重试</Button>}
    </section>
  </main>;
}

export function LessonPage(props: LessonPageProps) {
  const { courseId = "", materialId = "" } = useParams();
  const [params] = useSearchParams();
  const runtime = applicationServices.courseRepository.getCourse(courseId);
  const actor = props.session?.userId ?? null;
  const location = useLocation();
  const { state } = location;
  const requested = params.getAll("edition");
  const design = params.get("experience") === "design" && canDesignCourse(props.session);
  const edition = runtime?.revision;
  const visit = useMemo(() => coursePreviewEnabled && edition ? { actor, edition, design } : undefined, [actor, edition, design]);
  if ((state?.readingOwner && state.readingOwner !== actor) || !runtime || runtime.course.id !== courseId ||
    (requested.length && (!visit || design || !matchesPublishedEdition(runtime, actor ?? undefined, requested))) ||
    (coursePreviewEnabled && (!visit || ((!design || runtime.course.courseType === "personal") &&
      !matchesPublishedEdition(runtime, actor ?? undefined, [runtime.revision])))))
    return <MaterialUnavailable/>;
  // Pin a direct visit to this history entry before the reader can save progress.
  if (actor && !state?.readingOwner)
    return <Navigate replace to={location} state={{ ...state, readingOwner: actor }} />;
  // Changes of identity, edition or authoring mode discard every local draft,
  // pending verification and PDF document. Segment-only changes keep the reader.
  return <MaterialEntry key={JSON.stringify([actor, courseId, materialId, edition, design])}
    {...props} baseRuntime={runtime} materialId={materialId} visit={visit} design={design}/>;
}

function MaterialEntry({ baseRuntime, materialId, visit, design, ...props }: LessonPageProps & {
  baseRuntime: CourseRuntimeData; materialId: string; visit?: MaterialVisit; design: boolean;
}) {
  const courseId = baseRuntime.course.id;
  const [attempt, retry] = useState(0);
  const [transient, setTransient] = useState(false);
  const [allowed, setAllowed] = useState<boolean | null>(visit || design ? null : true);
  const [draftState, setDraftState] = useState<CourseAuthoringDraftState | null>(null);
  useEffect(() => {
    if (!visit && !design) return;
    let pending: AbortController | undefined;
    async function authorize(signal: AbortSignal) {
      if (design) {
        // An unpublished article exists only in the author's own draft. Never
        // look it up as a learner material or let a text-only grant read it.
        const { authority, draft } = await applicationServices.courseAuthoringDraftRepository.getDraft(courseId);
        if (visit && (!authority || !authority.canEdit || authority.maintenance || authority.actor !== visit.actor ||
          authority.courseId !== courseId || authority.courseRevision !== visit.edition ||
          (draft && draft.state.courseId !== courseId))) return false;
        if (!signal.aborted) setDraftState(draft?.state ?? null);
      } else if (visit) {
        await verifyMaterialVisit(courseId, materialId, visit, signal);
      }
      return true;
    }
    function check() {
      pending?.abort();
      const { signal } = pending = new AbortController();
      void authorize(signal).then(valid => {
        if (!signal.aborted) {
          setTransient(false);
          setAllowed(valid);
        }
      }).catch((error: unknown) => {
        if (signal.aborted) return;
        setDraftState(null);
        setTransient(!(error instanceof ApiRequestError && [400,401,403,404,409,410].includes(error.status)));
        setAllowed(false);
      });
    }
    check();
    if (visit) {
      window.addEventListener("focus", check);
      window.addEventListener("classwork-change", check);
    }
    return () => {
      pending?.abort();
      window.removeEventListener("focus", check);
      window.removeEventListener("classwork-change", check);
    };
  }, [courseId, design, materialId, visit, attempt]);
  const runtime = useMemo(() => draftState ? applyCourseAuthoringDraft(baseRuntime, draftState) : baseRuntime, [baseRuntime, draftState]);
  const material = getCourseMaterial(runtime, materialId);
  const userState = useOptionalUserCourseState(allowed ? props.session?.userId : undefined, courseId);
  if (allowed === null) return <main className="atlas-lesson-page material-reader-current"><p role="status">正在核对课件版本…</p></main>;
  if (!allowed || !material || material.courseId !== courseId)
    return <MaterialUnavailable retry={transient ? () => { setAllowed(null); retry(count=>count+1); } : undefined}/>;
  return <MaterialReaderShell {...props} runtime={runtime} material={material} visit={visit} userState={userState}
    savedState={userState?.materialStates[material.id]} draftState={draftState}/>;
}
