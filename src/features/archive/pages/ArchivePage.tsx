import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import { hasWebGL2 } from "@/shared/browser/webgl";
import {courseStatusLabel} from "@/shared/learning/courseFrontier";
import {platformNextPractice} from "@/features/course/path/platformNextPractice";
import {useCourseInspections} from "@/features/course/path/useCourseInspections";
import {courseMicroAsset} from "@/features/course/requiredMicro";
import { showSocialPreview } from "@/shared/browser/socialPreview";
import { isRepeatPress } from "@/shared/ui/useActivationGuard";
import { Button } from "@/shared/ui/Button";
import { useClassData } from "@/features/course/classroom/client";
import { classroomCourseRuntime, classroomCourseState } from "@/features/course/classroom/courseCatalog";
import type { ClassCourseMap } from "@/features/course/classroom/courseMap";
import type { KnowledgeGraph } from "@/features/knowledge/types";
import type { UserKnowledgeRecord } from "@/features/profile/types";
import { Lock, Network, RefreshCcw } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { applicationServices } from "@/app/services/applicationServices";
import { useAssistantRuntime, AssistantRuntimeProvider } from "@/features/assistant/AssistantRuntimeContext";
import type { AssistantContext } from "@/features/assistant/assistantContext";
import type { AssistantContextSnapshot } from "@/features/assistant/assistantContract";
import { EduFlowAssistant } from "@/features/assistant/components/EduFlowAssistant";
import { ASSISTANT_ARCHIVE_PANEL_SOURCE } from "@/features/assistant/assistantSessionScope";
import { authGateState } from "@/features/auth/authRedirect";
import type { MockSession } from "@/features/auth/types";
import { buildCourseGraphData, matchesPublishedEdition, type CourseGraphData } from "@/features/course/runtime/courseRuntime";
import { isCourseVisibleToViewer } from "@/features/course/runtime/courseVisibility";
import { courseEntryState } from "@/features/course/pages/courseEntry";
import { WorkflowCreateDialog } from "@/features/workflow/pages/WorkflowCreateDialog";
import { filterPointIds } from "../model/pointFilter";
import { mapLearningEntries } from "../model/mapLearning";
import { createMicroLearningNavigation } from "@/features/learning/micro/microLearning";
import { archivePointContext } from "../model/classroomCourses";
import { coursePageHref } from "@/features/home/panelParams";
import { clearArchiveCourseView, courseSceneKey, rememberCourseEnterSnapshot, rememberCourseOrigin, readArchiveCourseView, rememberArchiveCourseView } from "@/features/course/immersive/courseTransition";
import { useDomainGovernance } from "@/features/knowledge/domain/domainStore";
import { globalKnowledgeAccess, userKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import type { FollowedPerson } from "@/features/profile/people/PeopleRepository";
import { ArchivePeopleBar } from "../components/ArchivePeopleBar";
import { ArchivePersonPanel, ArchivePeopleSharePanel, type PanelPerson } from "../components/ArchivePeoplePanels";
import { ArchiveNotificationsDialog } from "../components/ArchiveSocialDialogs";
import { ArchiveAssistantPanel, GuestAssistantCard } from "../components/ArchiveAssistantPanel";
import { ArchiveCourseFocusBar, ArchiveDraftFocusBar, ArchiveLevelChip, ArchiveNodePanel } from "../components/ArchiveChrome";
import { SceneZoomToolbar } from "@/shared/scene/SceneZoomToolbar";
import { ArchiveSearchPanel } from "../components/ArchiveSearchPanel";
import type { ArchiveAtlasSceneHandle } from "../components/ArchiveAtlasScene";
import { buildArchiveModel, archiveCourseKnowledgeIds, searchArchive, type ArchiveCourse, type ArchiveModel } from "../model/atlasModel";
import { useArchiveModelData } from "../model/useArchiveModel";
import { communityByNodeId, detectAtlasCommunities } from "../model/atlasCommunities";
import { readAtlas3DLayoutCache, type Atlas3DLayout } from "../model/atlas3dLayout";
import { requestAtlas3DLayout } from "../model/atlas3dLayoutClient";
import { requestPersonLayout } from "../model/personLayoutClient";
import type { PersonLayout } from "../model/personLayout";
import { buildCoursePlane, buildDraftPlane, type CoursePlaneLayout } from "../model/coursePlaneLayout";
import { selectCurrentChapterId } from "../model/courseCurrentChapter";
import { deriveAssistantPresentation, type ArchiveAssistantPresentation } from "../model/assistantPresentation";
import { parseArchiveSearch, type ArchivePanel } from "../model/atlasParams";
import "./archive.css";
import "./archive3d.css";

const ArchiveAtlasScene = lazy(() => import("../components/ArchiveAtlasScene"));

// Warm the actual route and renderer. Dynamic imports already share modules.
async function preloadCourse(course: ArchiveCourse) {
  if (course.classroom) {
    await Promise.all([import("@/features/course/classroom/StudentCourse"),
      import("@/features/course/classroom/ClassCourseTree")]);
    return;
  }
  await Promise.all([import("@/features/course/pages/CourseGraphPage"),
    ...(coursePreviewEnabled && (course.source==="platform" || course.source==="personal")
      ? [import("@/features/course/classroom/PlatformCourse"),import("@/features/course/classroom/ClassCourseTree")]
      : [import("@/features/course/immersive/CourseImmersivePage")])]);
}

function archiveSceneKey(viewer:string|undefined,course:ArchiveCourse) {
  const issued=course.classroom;
  return issued ? courseSceneKey(viewer,issued.courseId,issued.revision,issued.deliveryId)
    : courseSceneKey(viewer,course.id,course.revision);
}

const EMPTY_PRESENTATION: ArchiveAssistantPresentation = {
  state: "idle",
  candidateIds: [],
  targetIds: [],
  prerequisiteIds: [],
  draftIds: [],
  draftDepth: new Map(),
  matchCount: 0
};

// This page owns goal planning through its left panel. The floating Assistant
// keeps every other ability but hides the duplicate planning entry.
const ARCHIVE_OWNED_CAPABILITIES = ["goal-planning"] as const;

type SceneMode = "default" | "person" | "course" | "draft";

function plannedWeeks(text: string | undefined, knowledgeCount: number) {
  const match = text?.match(/([0-9]+|[一二三四五六七八九十]+)\s*周/);
  if (match) {
    const numeric = Number(match[1]);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
    const chinese: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    if (chinese[match[1]]) return chinese[match[1]];
  }
  return Math.max(1, Math.ceil(knowledgeCount / 4));
}

function shortName(person: FollowedPerson) {
  return person.displayName.replace(/^示例\s*·\s*/, "");
}

function useArchiveData(session: MockSession | null, refreshToken: number) {
  const data = useArchiveModelData(session, refreshToken);
  const built = useMemo(() => ({ model: data.model, error: data.error }), [data.model, data.error]);
  const cachedLayout = useMemo(
    () => built.model ? readAtlas3DLayoutCache(built.model.nodes, built.model.edges) : null,
    [built.model]
  );
  const [layoutResult, setLayoutResult] = useState<{ model: ArchiveModel; layout: Atlas3DLayout; elapsed: number; cached: boolean; usedWorker: boolean } | null>(null);
  useEffect(() => {
    if (!built.model) return;
    if (cachedLayout) {
      const perf = (window as unknown as { __archivePerf?: Record<string, number> }).__archivePerf ?? {};
      perf.defaultLayoutMs = 0;
      perf.defaultLayoutCached = 1;
      perf.defaultLayoutWorker = 0;
      (window as unknown as { __archivePerf?: Record<string, number> }).__archivePerf = perf;
      console.info("[archive] default 3D layout 0.0ms (cache)");
      return;
    }
    let live = true;
    const start = performance.now();
    const request = requestAtlas3DLayout(built.model.nodes, built.model.edges);
    void request.promise.then((layout) => {
      if (!live) return;
      const elapsed = performance.now() - start;
      setLayoutResult({ model: built.model!, layout, elapsed, cached: request.cached, usedWorker: request.usedWorker });
      const perf = (window as unknown as { __archivePerf?: Record<string, number> }).__archivePerf ?? {};
      perf.defaultLayoutMs = Math.round(elapsed * 10) / 10;
      perf.defaultLayoutCached = request.cached ? 1 : 0;
      perf.defaultLayoutWorker = request.usedWorker ? 1 : 0;
      (window as unknown as { __archivePerf?: Record<string, number> }).__archivePerf = perf;
      console.info(`[archive] default 3D layout ${elapsed.toFixed(1)}ms (${request.usedWorker ? "worker" : "main"})`);
    }).catch((layoutError) => {
      if (live) console.error("Atlas layout failed", layoutError);
    });
    return () => { live = false; };
  }, [built.model, cachedLayout]);
  const layout = layoutResult?.model === built.model ? layoutResult.layout : cachedLayout;
  const layoutElapsed = layoutResult?.model === built.model ? layoutResult.elapsed : 0;
  const layoutCached = layoutResult?.model === built.model ? layoutResult.cached : Boolean(cachedLayout);
  return { ...data, model: built.model, layout, layoutElapsed, layoutCached, error: built.error };
}

function ArchiveAssistantBridge({ session, model, context, seedGoal, open, onOpenChange, onPresentation, onOpenBrief }: {
  session: MockSession;
  model: ArchiveModel;
  context: AssistantContextSnapshot;
  seedGoal: { key: string; goal: string } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPresentation: (presentation: ArchiveAssistantPresentation) => void;
  onOpenBrief: (briefMessageId: string, sessionId: string) => void;
}) {
  const runtime = useAssistantRuntime();
  // undefined follows the newest result; null clears the panel until a new
  // request returns; a message id keeps the result bound to that request.
  const [planningMessageId, setPlanningMessageId] = useState<string | null | undefined>(undefined);
  const clearPlanning = useCallback(() => setPlanningMessageId(null), []);
  const bindPlanning = useCallback((messageId: string | null) => setPlanningMessageId(messageId), []);
  const presentation = useMemo(() => deriveAssistantPresentation({
    messages: runtime.messages,
    model,
    sending: runtime.sending,
    error: runtime.error,
    planningMessageId
  }), [model, planningMessageId, runtime.error, runtime.messages, runtime.sending]);
  useEffect(() => { onPresentation(presentation); }, [onPresentation, presentation]);
  return <ArchiveAssistantPanel
    session={session}
    model={model}
    context={context}
    presentation={presentation}
    seedGoal={seedGoal}
    open={open}
    onOpenChange={onOpenChange}
    onOpenBrief={onOpenBrief}
    onReplan={clearPlanning}
    onPlanningBound={bindPlanning}
  />;
}

export function ArchivePage({ session, onRetry }: { session: MockSession | null; onRetry?: () => Promise<void> }) {
  const navigate = useNavigate();
  const location = useLocation();
  const reducedMotion = Boolean(useReducedMotion());
  const [searchParams, setSearchParams] = useSearchParams();
  const urlState = useMemo(() => {
    const parsed = parseArchiveSearch(location.search);
    if (showSocialPreview()) return parsed;
    return { ...parsed, comparePersonIds: parsed.comparePersonIds.filter(id=>id==="me"),
      panel: ["people","share","notifications"].includes(parsed.panel ?? "") ? undefined : parsed.panel };
  }, [location.search]);
  const [refreshToken, setRefreshToken] = useState(0);
  const { classCatalog, classroomCourses, pointEntriesFor, mapUnavailable, reloadMap, mapLearning, classPoints,
    governance: atlasGovernance, model: baseModel, layout, layoutCached, error: dataError, revision, runtimes, graph, records, courseStates } = useArchiveData(session, refreshToken);
  // The URL owns the focus. A node deep link may keep its parent course.
  const focusedCourseId = urlState.focus.type === "course" ? urlState.focus.id
    : urlState.focus.type === "knowledge" ? searchParams.get("course") : null;
  const issued = classroomCourses.find(course=>course.id===focusedCourseId)?.classroom;
  const edition = useClassData<{map:ClassCourseMap; graph:KnowledgeGraph; revision:number; statuses:UserKnowledgeRecord[]}>(
    "course-map",{id:issued?.deliveryId??""},refreshToken,!!issued && !!session,session?.userId??""
  );
  const projection = useMemo(()=>{
    const data=edition.data;
    if(!session || !issued || !data || data.revision!==issued.revision)return;
    const rows=classCatalog.deliveries.filter(row=>row.courseId===issued.courseId && row.classId===issued.classId);
    const runtime=classroomCourseRuntime(data.map,issued.classId,issued.courseId,issued.revision);
    const state=classroomCourseState(data.map,rows,session.userId,issued.revision,{courseId:issued.courseId,currentRevision:issued.revision});
    const knowledge=Array.from(new Map([...records,...data.statuses].map(row=>[row.nodeId,row])).values());
    const merged={
      ...graph,
      nodes:Array.from(new Map([...graph.nodes,...data.graph.nodes].map(n=>[n.id,n])).values()),
      edges:Array.from(new Map([...graph.edges,...data.graph.edges].map(e=>[e.id,e])).values())
    };
    const model=buildArchiveModel({graph:merged,governance:atlasGovernance,runtimes,records:knowledge,courseStates,
      microFor:(courseId,nodeId)=>courseMicroAsset(applicationServices.microLearningRepository,courseId,nodeId)});
    return {model,runtime,state,records:data.statuses,graph:data.graph};
  },[session,issued,edition.data,classCatalog.deliveries,graph,records,atlasGovernance,runtimes,courseStates]);
  const model = useMemo<ArchiveModel | null>(() => {
    const base=projection?.model??baseModel;
    if(!base)return null;
    const classes=classroomCourses.map(course=>projection && course.id===focusedCourseId ?
      {...course,coveredKnowledgeIds:Array.from(new Set(projection.runtime.curriculumCoverages.map(c=>c.nodeId)))}:course);
    return {...base,courses:[...classes,...base.courses]};
  },[projection,baseModel,classroomCourses,focusedCourseId]);
  const courseById = useMemo(() => new Map(model?.courses.map(course=>[course.id,course])), [model]);
  const sceneRef = useRef<ArchiveAtlasSceneHandle>(null);
  const [percent, setPercent] = useState(100);
  const [level, setLevel] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState((urlState.panel === "search" || urlState.panel === "courses"));

  const [query, setQuery] = useState(urlState.search);

  const [selectedPeopleIds, setSelectedPeopleIds] = useState<string[]>(urlState.comparePersonIds);
  const [people, setPeople] = useState<readonly FollowedPerson[]>([]);
  const [peopleError, setPeopleError] = useState("");
  const [socialOpen, setSocialOpen] = useState(urlState.panel === "people" || urlState.panel === "share");
  const notificationsOpen = urlState.panel === "notifications";
  const [personPanelCollapsed, setPersonPanelCollapsed] = useState(false);
  const [assistant, setAssistant] = useState<ArchiveAssistantPresentation>(EMPTY_PRESENTATION);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [seedGoal, setSeedGoal] = useState<{ key: string; goal: string } | null>(null);
  const [personLayout, setPersonLayout] = useState<PersonLayout | null>(null);
  const [sceneReady, setSceneReady] = useState(false);
  const courseFramedRef = useRef(false);
  const [failedPlane, setFailedPlane] = useState<string | null>(null);
  const [layoutAttempt, retryLayout] = useState(0);
  const [resolvedPlane, setResolvedPlane] = useState<{ key: string; plane: CoursePlaneLayout } | null>(null);
  const [draftPlane, setDraftPlane] = useState<CoursePlaneLayout | null>(null);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" ? true : navigator.onLine);
  const [retrying, setRetrying] = useState(false);
  const [retryMessage, setRetryMessage] = useState("");
  const [lastGoodAt, setLastGoodAt] = useState<number | null>(null);
  const previousPeopleKey = useRef("");
  const personFocusIdsRef = useRef<string[]>([]);
  const initialisedRef = useRef(false);


  const error = !online || Boolean(dataError);
  const hasHistory = Boolean(model?.hasLearningHistory);
  const communities = useMemo(() => model ? detectAtlasCommunities(model.nodes, model.edges) : [], [model]);
  const communityByNode = useMemo(() => communityByNodeId(communities), [communities]);
  const focusedCourse = useMemo(() => model?.courses.find((course) => course.id === focusedCourseId) ?? null, [focusedCourseId, model]);
  const focusedRuntime = useMemo(() => projection?.runtime ?? runtimes.find((runtime) => runtime.course.id === focusedCourseId) ?? null, [focusedCourseId, runtimes, projection]);
  const focusedGraphData = useMemo<CourseGraphData | null>(() => {
    if (!focusedRuntime) return null;
    try {
      if(projection)return buildCourseGraphData(projection.runtime,projection.state,projection.graph,projection.records);
      return buildCourseGraphData(focusedRuntime, session ? courseStates.get(focusedRuntime.course.id) : undefined, graph, records);
    } catch {
      return null;
    }
  }, [courseStates, focusedRuntime, graph, records, session, projection]);
  // The course plane opens on the chapter the learner is actually on. This is
  // a projection of real course state; it only chooses a camera anchor.
  const currentChapterId = useMemo(() => focusedGraphData
    ? selectCurrentChapterId({ chapters: focusedGraphData.chapters, nodes: focusedGraphData.knowledgeNodes })
    : null, [focusedGraphData]);
  // Collapsing the panel hides every trace of its result on the map; the
  // presentation itself stays available so reopening can restore valid hits.
  const visibleAssistant = assistantOpen ? assistant : EMPTY_PRESENTATION;
  const draftActive = Boolean(session) && visibleAssistant.state === "brief" && visibleAssistant.draftIds.length > 0 && !focusedCourse;
  const [practice,setPractice]=useState<{actor:string;point:string}|null>(null);
  const selectedNode = model && selectedId ? model.nodeById.get(selectedId) ?? null : null;
  // Suggestions are display data only. A navigation refresh must not replace
  // the graph, restart the 3D layout or change the current selection.
  const ordinary = coursePreviewEnabled && session && (searchOpen || selectedNode)
    ? model?.courses.filter(course=>!course.classroom && course.state==="active")??[]:[];
  const inspections=useCourseInspections(session?.userId,ordinary,revision);
  const catalog=useMemo(()=>model?.courses.map(course=>{
    if(course.classroom || course.state!=="active" || !coursePreviewEnabled)return course;
    const runtime=runtimes.find(item=>item.course.id===course.id);
    if(runtime?.course.courseType==="personal")return course;
    const plan=inspections?.get(course.id);
    if(!runtime || !plan)return {...course,nextLabel:plan===null?"下一步暂时无法读取":"查看课程要求"};
    const nextPractice=platformNextPractice(runtime,plan);
    const point=plan.path.find(item=>item.nodeId===plan.nextAction.nodeId);
    const nextLabel=nextPractice?"下一步「"+nextPractice.title+"」":plan.nextAction.resourceKind==="assignment"?
      "请进入课程核对版本和学习位置":point?"下一步「"+point.title+"」":
      plan.courseStatus?courseStatusLabel(plan.courseStatus):"查看课程要求";
    return {...course,nextLabel,nextPractice};
  })??[],[model,runtimes,inspections]);
  const [sourceFilter,setSourceFilter]=useState("");
  const [limit,setLimit]=useState(20);
  const filter=mapLearning && session && searchOpen ? sourceFilter : "";
  const filterIds=useMemo(()=>model && filter ? filterPointIds(model,filter,classPoints??[],classCatalog.counts) : null,
    [model,filter,classPoints,classCatalog.counts]);
  const searchResults = useMemo(() => model ? searchArchive(model, query, !session ? [] : people,
    filterIds ? {ids:filterIds,limit} : undefined) : null, [model, people, query, session,filterIds,limit]);
  const courseNodeIds = useMemo(() => model && focusedCourse ? archiveCourseKnowledgeIds(model, focusedCourse.id) : new Set<string>(), [focusedCourse, model]);
  const draftNodeIds = useMemo(() => new Set(draftActive ? visibleAssistant.draftIds : []), [draftActive, visibleAssistant.draftIds]);
  const selectedPeople = useMemo<PanelPerson[]>(() => {
    if (!model) return [];
    return selectedPeopleIds.flatMap((id) => {
      if (id === "me") return [{ id: "me", name: "我", accent: "me", nodeIds: new Set(model.mineNodeIds) }];
      const person = people.find((candidate) => candidate.id === id);
      if (!person) return [];
      return [{ id: person.id, name: shortName(person), accent: person.accent, nodeIds: new Set(person.sharedKnowledgeIds ?? []), person }];
    });
  }, [model, people, selectedPeopleIds]);
  const personMembers = useMemo(() => new Set(selectedPeople.flatMap((person) => Array.from(person.nodeIds))), [selectedPeople]);
  const planeKey = focusedGraphData && JSON.stringify([focusedCourseId, issued?.revision, focusedGraphData.courseId, focusedGraphData.revision]);
  const planeFailed = !!planeKey && failedPlane === planeKey;
  const courseFailure = issued && edition.error ? "课程读取失败" :
    planeFailed || (!focusedGraphData && (!issued || edition.data)) ? "暂时无法显示课程章节" : null;
  const coursePlane = resolvedPlane && resolvedPlane.key === planeKey ? resolvedPlane.plane : null;
  const sceneMode: SceneMode = focusedCourse && coursePlane ? "course" : draftActive && draftPlane ? "draft" : selectedPeopleIds.length ? "person" : "default";
  const scenePositions = sceneMode === "person" ? personLayout?.positions ?? null : null;
  const scenePlanePositions = focusedCourse ? coursePlane?.positions ?? null : draftActive ? draftPlane?.positions ?? null : null;
  const scenePlaneIds = focusedCourse ? courseNodeIds : draftActive ? draftNodeIds : new Set<string>();
  const scenePlaneChapters = focusedCourse ? coursePlane?.chapters ?? [] : draftActive ? draftPlane?.chapters ?? [] : [];
  const scenePlaneDependencies = focusedCourse ? coursePlane?.dependencies ?? [] : draftActive ? draftPlane?.dependencies ?? [] : [];
  const scenePlaneCardSize = focusedCourse
    ? coursePlane ? { width: coursePlane.cardWidth, height: coursePlane.cardHeight } : null
    : draftActive && draftPlane ? { width: draftPlane.cardWidth, height: draftPlane.cardHeight } : null;
  const scenePlaneTargetIds = useMemo(
    () => new Set((focusedRuntime?.targetKnowledge ?? []).map((target) => target.nodeId)),
    [focusedRuntime]
  );
  const personPanelOpen = Boolean(session) && selectedPeopleIds.length > 0 && !socialOpen;
  // The top-left slot holds one panel at a time: search and the assistant both
  // make the person / people-share panel yield to a small strip, and the
  // previous expanded state returns as soon as both overlays are closed.
  const searchYieldsPanel = searchOpen && (personPanelOpen || (Boolean(session) && socialOpen));
  const personPanelCollapsedForOverlay = personPanelOpen && (personPanelCollapsed || searchOpen || assistantOpen);
  // When search takes the slot, frame the scene to the wider search panel.
  const [compactMap, setCompactMap] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(max-width: 760px)").matches === true);
  useEffect(() => {
    if (!window.matchMedia) return;
    const media = window.matchMedia("(max-width: 760px)");
    const update = () => setCompactMap(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  // Closing search exposes the canvas under the pressed row. Suppress only
  // the follow-up at that spot, before the canvas starts a second gesture.
  const searchPress = useRef<{ x: number; y: number; at: number } | null>(null);
  const mapRoot = useRef<HTMLElement>(null);
  const leftInset = !compactMap && personPanelOpen ? (searchOpen ? 386 : personPanelCollapsed || assistantOpen ? 156 : 360) : 0;

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);

  // The panel owns when it opens; a background presentation update must never
  // reopen a panel the learner collapsed.

  useEffect(() => {
    if (model && !error) setLastGoodAt(Date.now());
  }, [error, model]);

  useEffect(() => {
    if (!session || !showSocialPreview()) { setPeople([]); return; }
    let live = true;
    const repository = applicationServices.preview?.peopleRepository;
    if (!repository) { setPeopleError("关注关系尚未接入。"); return; }
    void repository.listFollowed(session.userId).then((items) => { if (live) { setPeople(items); setPeopleError(""); } }).catch(() => { if (live) setPeopleError("关注的人暂时无法加载。"); });
    return () => { live = false; };
  }, [session]);

  useEffect(() => {
    if (!model || initialisedRef.current) return;
    initialisedRef.current = true;
    if (urlState.focus.type === "course") {

      setPersonPanelCollapsed(false);
    } else if (urlState.focus.type === "knowledge" && model.nodeById.has(urlState.focus.id)) {
      setSelectedId(urlState.focus.id);
      sceneRef.current?.shiftForDetail(true);
    } else if (urlState.focus.type === "me") {
      setSelectedPeopleIds(["me"]);
    }
    if ((urlState.panel === "search" || urlState.panel === "courses")) setSearchOpen(true);
    if (urlState.panel === "people" || urlState.panel === "share") setSocialOpen(true);
    if (urlState.comparePersonIds.length) setSelectedPeopleIds(urlState.comparePersonIds);
  }, [model, urlState]);

  // React to navigation, not background updates to the atlas.
  useEffect(() => {
    const search = urlState.panel === "search" || urlState.panel === "courses";
    setSearchOpen(search);
    if (search && urlState.search) setQuery(urlState.search);
    setSelectedId(urlState.focus.type === "knowledge" ? urlState.focus.id : null);
  }, [urlState]);

  // Person-centred layout: deterministic and cached; large graphs move to a worker.
  useEffect(() => {
    if (!layout || !model || !selectedPeopleIds.length) { setPersonLayout(null); return; }
    let live = true;
    const start = performance.now();
    const request = requestPersonLayout({
      structureKey: layout.structureKey,
      defaultPositions: layout.positions,
      nodes: model.nodes,
      edges: model.edges,
      memberIds: personMembers
    });
    void request.promise.then((next) => {
      if (!live) return;
      const elapsed = performance.now() - start;
      setPersonLayout(next);
      const perf = (window as unknown as { __archivePerf?: Record<string, number> }).__archivePerf ?? {};
      perf.personLayoutMs = Math.round(elapsed * 10) / 10;
      if (!perf.personLayoutFirstMs) perf.personLayoutFirstMs = Math.round(elapsed * 10) / 10;
      (window as unknown as { __archivePerf?: Record<string, number> }).__archivePerf = perf;
      console.info(`[archive] person layout ${elapsed.toFixed(1)}ms (${request.usedWorker ? "worker" : "main"})`);
      personFocusIdsRef.current = [...next.memberIds, ...Object.entries(next.hopByNodeId).filter(([, hop]) => hop <= 1).map(([id]) => id)];
    }).catch((layoutError) => {
      if (live) console.error("Person layout failed", layoutError);
    });
    return () => { live = false; };
  }, [layout, model, selectedPeopleIds.join(","), personMembers]);

  // Course plane uses the existing ELK course projection.
  useEffect(() => {
    courseFramedRef.current = false;
    if (!planeKey || !focusedGraphData) { setResolvedPlane(null); return; }
    let live = true;
    setFailedPlane(null);
    void buildCoursePlane(focusedGraphData).then((plane) => {
      if (live) setResolvedPlane({ key: planeKey, plane });
    }).catch(() => {
      if (live) setFailedPlane(planeKey);
    });
    return () => { live = false; };
    // A status-only refresh must not restart ELK or move the camera.
  }, [planeKey, layoutAttempt]);

  // N08 brief: the draft Knowledge set is laid out by the same ELK projection.
  useEffect(() => {
    if (!draftActive || !model) { setDraftPlane(null); return; }
    let live = true;
    void buildDraftPlane({ ids: visibleAssistant.draftIds, edges: model.edges, titles: new Map(model.nodes.map((node) => [node.id, node.title])) }).then((plane) => {
      if (live) setDraftPlane(plane);
    }).catch((planeError) => {
      if (live) console.error("Draft plane layout failed", planeError);
    });
    return () => { live = false; };
  }, [visibleAssistant.draftIds, draftActive, model]);

  const selectedNodeRef = useRef(false);
  selectedNodeRef.current = Boolean(selectedNode);
  const fitCourseInView = useCallback((mode: "readable" | "all" = "readable") => {
    if (!focusedCourse && !draftActive) return;
    if (!sceneReady) return;
    const root = mapRoot.current;
    if (!root) return;
    const bounds = root.getBoundingClientRect();
    const rect = (selector: string) => root.querySelector(selector)?.getBoundingClientRect();
    const side = rect(".ef-atlas-panel, .ef-atlas-strip");
    const detail = rect(".ef-atlas-detail");
    const bar = rect(".ef-atlas-coursebar");
    const login = rect(".ef-archive-assistant.is-locked");
    // On short landscape screens the floating assistant shares the card row.
    const trigger = root.ownerDocument.querySelector(".course-design-assistant-trigger")?.getBoundingClientRect();
    const rightClearance = trigger?.width && trigger.top < bounds.top + bounds.height / 2 + 72
      ? Math.max(12, bounds.right - trigger.left + 8) : 12;
    const bottom = compactMap ? Math.max(96, ...[side, detail, login].map(r => r ? bounds.bottom - r.top + 8 : 0)) : 96;
    sceneRef.current?.fitCourse({
      left: compactMap ? 8 : Math.max(leftInset, (login?.right ?? bounds.left) - bounds.left) + 12,
      right: !compactMap && detail ? Math.max(rightClearance, bounds.right - detail.left + 12) : rightClearance,
      top: bar ? bar.bottom - bounds.top + 8 : 120,
      bottom
    }, {
      mode,
      ...(mode === "readable" && currentChapterId ? { anchorChapterId: currentChapterId } : {})
    });
  }, [compactMap, currentChapterId, draftActive, focusedCourse, leftInset, sceneReady]);

  const fitRef = useRef(fitCourseInView);
  fitRef.current = fitCourseInView;
  const planeVisible = Boolean(scenePlanePositions);
  useEffect(() => {
    const panel = mapRoot.current?.querySelector(".ef-atlas-panel, .ef-atlas-strip");
    if (!panel || !planeVisible || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (courseFramedRef.current && !selectedNodeRef.current) fitRef.current();
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, [planeVisible, personPanelCollapsedForOverlay, personPanelOpen, compactMap]);

  const fitPersonFocus = useCallback(() => {
    if (!sceneReady || !personFocusIdsRef.current.length) return;
    sceneRef.current?.fitIds(personFocusIdsRef.current, {
      padding: 1.32,
      insets: { left: leftInset + 12, right: 12, top: 78, bottom: 96 }
    });
  }, [leftInset, sceneReady]);

  // Container/window resize: re-frame whichever of the three layouts is
  // active. The scene debounces its ResizeObserver before calling this.
  const refitCurrentView = useCallback(() => {
    if (!sceneReady) return;
    if (focusedCourse || draftActive) { fitCourseInView(); return; }
    if (selectedPeopleIds.length && personFocusIdsRef.current.length) { fitPersonFocus(); return; }
    sceneRef.current?.fitAll({ padding: 1.08, insets: selectedNodeRef.current ? { right: 392 } : undefined });
  }, [draftActive, fitCourseInView, fitPersonFocus, focusedCourse, sceneReady, selectedPeopleIds.length]);

  // Person focus frames the core inside the free area and re-frames whenever
  // the person panel opens, collapses or switches to its strip.
  useEffect(() => {
    if (!sceneReady || focusedCourse || draftActive || !selectedPeopleIds.length || !personLayout || !personFocusIdsRef.current.length) return;
    const timer = window.setTimeout(() => fitPersonFocus(), 50);
    return () => window.clearTimeout(timer);
  }, [draftActive, fitPersonFocus, focusedCourse, personLayout, sceneReady, selectedPeopleIds.length]);

  useEffect(() => {
    if (!sceneReady || !focusedCourse || !scenePlanePositions || courseFramedRef.current) return;

    // Returning from the course restores the exact pre-entry course-plane
    // camera; a cold deep link gets a fresh fit instead. Selection later must
    // only pan for the detail panel, never reframe or shrink the plane.
    const key = archiveSceneKey(session?.userId,focusedCourse);
    const saved = key ? readArchiveCourseView(key) : null;
    const timer = window.setTimeout(() => {
      courseFramedRef.current = true;
      if (key && saved) {
        clearArchiveCourseView(key);
        sceneRef.current?.applyCourseView(saved, !reducedMotion);
      }
      else fitCourseInView();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [currentChapterId, fitCourseInView, focusedCourse, reducedMotion, scenePlanePositions, sceneReady, session?.userId]);

  useEffect(() => {
    if (!sceneReady) return;
    sceneRef.current?.shiftForDetail(Boolean(selectedId));
  }, [sceneReady, selectedId]);

  useEffect(() => {
    if (selectedPeopleIds.length) return;
    if (previousPeopleKey.current) {
      previousPeopleKey.current = "";
      setPersonPanelCollapsed(false);
      sceneRef.current?.fitAll();
    }
    previousPeopleKey.current = selectedPeopleIds.join(",");
  }, [selectedPeopleIds]);

  useEffect(() => {
    previousPeopleKey.current = selectedPeopleIds.join(",");
  }, [selectedPeopleIds]);

  const context = useMemo<AssistantContextSnapshot>(() => ({
    workspace: "explore",
    experienceMode: "learn",
    ...(focusedCourse ? { courseId: focusedCourse.id } : {}),
    ...(selectedId ? { knowledgeId: selectedId } : {})
  } as AssistantContextSnapshot), [focusedCourse, selectedId]);
  const surfaceContext = useMemo(() => ({
    ...context, userRole: session?.role, capabilities: session?.capabilities,
  } as AssistantContext), [context, session?.role, session?.capabilities]);

  const handlePresentation = useCallback((next: ArchiveAssistantPresentation) => {
    setAssistant(next);
  }, []);

  const setPanelParam = useCallback((panel: ArchivePanel) => {
    const next = new URLSearchParams(searchParams);
    if (panel) next.set("panel", panel);
    else next.delete("panel");
    if (panel !== "search") next.delete("search");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const closeNotifications = useCallback(() => {
    setPanelParam(null);
    // The account trigger stays mounted on the Archive. Return focus there so
    // closing the preview does not strand keyboard users on a removed dialog.
    window.setTimeout(() => document.getElementById("ef-account-trigger")?.focus(), 0);
  }, [setPanelParam]);

  const openSearch = useCallback(() => {
    setAssistantOpen(false);
    setSearchOpen(true);
    setPanelParam("search");
  }, [setPanelParam]);

  const closeSearch = useCallback(() => {
    setSourceFilter("");setLimit(20);
    setSearchOpen(false);
    setQuery("");
    setPanelParam(null);
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".atlas-discover-trigger")?.focus({preventScroll: true}));
  }, [setPanelParam]);

  const handleAssistantOpenChange = useCallback((next: boolean) => {
    setAssistantOpen(next);
    if (!next) return;
    setSearchOpen(false);
    setQuery("");
    setPanelParam(null);
  }, [setPanelParam]);

  const returnTo = location.pathname + location.search + location.hash;
  const openCourse = useCallback((courseId: string, origin?: DOMRect, focusKnowledgeId?: string) => {
    const course = courseById.get(courseId);
    // Browser history updates synchronously. Ignore a second activation
    // from the old scene, but allow a fresh click immediately after Back.
    if (!course || window.location.pathname !== location.pathname) return;
    const key = archiveSceneKey(session?.userId,course);
    // A search can open B while A is on the plane. Save A's camera for the
    // return trip, but only hand off a matching, authorized target plane.
    const plane = focusedCourse && coursePlane ? focusedCourse : null;
    const planeKey = plane && archiveSceneKey(session?.userId,plane);
    if (planeKey) rememberArchiveCourseView(planeKey,sceneRef.current?.getCourseView());
    if (key && origin) rememberCourseOrigin(key,origin);
    rememberCourseEnterSnapshot(key, key && key===planeKey && !reducedMotion
      ? sceneRef.current?.captureCoursePlaneSnapshot() : null);
    const issued = course.classroom;
    const runtime = runtimes.find(item=>item.course.id===course.id);
    const edition = course.revision && matchesPublishedEdition(runtime,session?.userId,[course.revision])
      ? course.revision : undefined;
    const path = coursePageHref(issued ?? {courseId,edition});
    const [pathname,search] = path.split("?");
    const params = new URLSearchParams(search);
    if (issued) params.set("edition",String(issued.revision));
    if (focusKnowledgeId) params.set("focus",issued ? focusKnowledgeId : "knowledge:"+focusKnowledgeId);
    // Commit the history entry with the click. A late preload must never
    // reopen this course after Back or a different selection.
    void preloadCourse(course).catch(() => undefined);
    navigate({pathname, search:params.toString()}, {
      state:courseEntryState("archive",returnTo), flushSync:true
    });
  }, [courseById, coursePlane, focusedCourse, location.pathname, navigate, reducedMotion, returnTo, runtimes, session?.userId]);

  const focusCourse = useCallback((courseId: string) => {
    const course = courseById.get(courseId);
    if (!course) return;
    courseFramedRef.current = false;
    void preloadCourse(course).catch(() => undefined);
    setSelectedId(null);
    sceneRef.current?.shiftForDetail(false);

    setSearchOpen(false);
    setSocialOpen(false);
    const next = new URLSearchParams(searchParams);
    next.delete("course");
    if (next.get("focus") === "me" && !next.has("compare")) next.set("compare","me");
    next.set("focus", `course:${courseId}`);
    next.delete("panel");
    next.delete("search");
    setSearchParams(next);
  }, [courseById, searchParams, setSearchParams]);

  const clearCourseFocus = useCallback(() => {
    courseFramedRef.current = false;

    setResolvedPlane(null);
    const next = new URLSearchParams(searchParams);
    next.delete("focus");
    next.delete("course");
    setSearchParams(next, { replace: true });
    window.setTimeout(() => {
      if (new URLSearchParams(window.location.search).has("focus")) return;
      if (selectedPeopleIds.length && personFocusIdsRef.current.length) {
        sceneRef.current?.fitIds(personFocusIdsRef.current, {
          padding: 1.32,
          insets: { left: leftInset + 12, right: 12, top: 78, bottom: 96 }
        });
      } else sceneRef.current?.fitAll({ padding: 1.08 });
    }, 80);
  }, [leftInset, searchParams, selectedPeopleIds.length, setSearchParams]);

  const selectNode = useCallback((id: string | null) => {
    setSelectedId(id);
    sceneRef.current?.shiftForDetail(Boolean(id));
    if (id) {
      const next = new URLSearchParams(searchParams);
      if (searchOpen) {
        setSearchOpen(false);
        setQuery("");
        next.delete("panel");
        next.delete("search");
      }
      if (focusedCourse) next.set("course", focusedCourse.id);
      next.set("focus", `knowledge:${id}`);
      setSearchParams(next, { replace: true });
    } else {
      const next = new URLSearchParams(searchParams);
      next.delete("course");
      if (focusedCourse) next.set("focus", `course:${focusedCourse.id}`);
      else if (next.get("focus")?.startsWith("knowledge:")) next.delete("focus");
      setSearchParams(next, { replace: true });
    }
  }, [focusedCourse, searchParams, setSearchParams, searchOpen]);

  const focusNodeCamera = useCallback((id: string) => {
    if (!model) return;
    const ids = new Set<string>([id]);
    model.edges.forEach((edge) => {
      if (edge.source === id) ids.add(edge.target);
      if (edge.target === id) ids.add(edge.source);
    });
    communityByNode.get(id)?.nodeIds.forEach((nodeId) => ids.add(nodeId));
    window.setTimeout(() => sceneRef.current?.fitIds(ids, { padding: 1.7 }), 50);
  }, [communityByNode, model]);

  const clearPeople = useCallback(() => {
    setSelectedPeopleIds([]);
    setPersonPanelCollapsed(false);
    setSocialOpen(false);
    const next = new URLSearchParams(searchParams);
    next.delete("compare");
    next.delete("panel");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const toggleMe = useCallback((shift: boolean) => {
    setSelectedId(null);
    sceneRef.current?.shiftForDetail(false);
    setPersonPanelCollapsed(false);
    setSocialOpen(false);
    setSelectedPeopleIds((current) => {
      if (shift) return current.includes("me") ? current.filter((id) => id !== "me") : current.length >= 3 ? current : [...current, "me"];
      return current.length === 1 && current[0] === "me" ? [] : ["me"];
    });
  }, []);

  const togglePerson = useCallback((person: FollowedPerson, shift: boolean) => {
    setSelectedId(null);
    sceneRef.current?.shiftForDetail(false);
    setPersonPanelCollapsed(false);
    setSocialOpen(false);
    setSelectedPeopleIds((current) => {
      if (shift) return current.includes(person.id) ? current.filter((id) => id !== person.id) : current.length >= 3 ? current : [...current, person.id];
      return current.length === 1 && current[0] === person.id ? [] : [person.id];
    });
  }, []);

  const compareWithMe = useCallback((personId: string) => {
    setSocialOpen(false);
    setSelectedId(null);
    sceneRef.current?.shiftForDetail(false);
    setPersonPanelCollapsed(false);
    setSelectedPeopleIds(Array.from(new Set(["me", personId])).slice(0, 3));
  }, []);

  const handlePersonSelect = useCallback((person: FollowedPerson) => {
    setSocialOpen(false);
    setSelectedId(null);
    sceneRef.current?.shiftForDetail(false);
    setPersonPanelCollapsed(false);
    setSelectedPeopleIds([person.id]);
  }, []);

  const closeDetailOrFocus = useCallback(() => {
    if (searchOpen) { closeSearch(); return; }
    if (selectedId) { selectNode(null); return; }
    if (focusedCourse) { clearCourseFocus(); return; }
    if (draftActive) return;
    if (selectedPeopleIds.length) { clearPeople(); return; }
  }, [searchOpen, clearCourseFocus, clearPeople, closeSearch, draftActive, focusedCourse, selectedId, selectNode, selectedPeopleIds.length]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (event.key === "Escape") {
        event.preventDefault();
        if (notificationsOpen) { closeNotifications(); return; }
        if (socialOpen && !searchOpen) { setSocialOpen(false); return; }
        closeDetailOrFocus();
        return;
      }
      if (typing) return;
      if (event.key === "/") { event.preventDefault(); openSearch(); }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [closeDetailOrFocus, closeNotifications, notificationsOpen, openSearch, socialOpen, searchOpen]);

  useEffect(() => {
    if (!assistantOpen || visibleAssistant.state === "idle") return;
    if (visibleAssistant.state === "brief") return;
    if (visibleAssistant.candidateIds.length) window.setTimeout(() => sceneRef.current?.fitIds(visibleAssistant.candidateIds, { padding: 1.9 }), 60);
  }, [assistantOpen, visibleAssistant.candidateIds, visibleAssistant.state]);

  const retry = useCallback(async () => {
    if (retrying) return;
    setRetrying(true);
    setRetryMessage("");
    try {
      await onRetry?.();
      setRefreshToken((value) => value + 1);
      setOnline(typeof navigator === "undefined" ? true : navigator.onLine);
      setRetryMessage(typeof navigator !== "undefined" && !navigator.onLine ? "仍处于离线状态，请检查网络后重试。" : "已重新加载地图。");
    } catch {
      setRetryMessage("重试失败，请检查网络后再试。");
    } finally {
      setRetrying(false);
    }
  }, [onRetry, retrying]);

  const learners = useMemo(() => {
    if (!selectedNode || !showSocialPreview()) return [];
    return [
      { name: "我", color: "var(--p-me)", has: selectedNode.isMine },
      ...people.map((person) => ({ name: shortName(person), color: `var(--p-${person.accent})`, has: Boolean(person.sharedKnowledgeIds?.includes(selectedNode.id)) }))
    ];
  }, [people, selectedNode]);

  if (!model) {
    return (
      <main className="ef-archive" data-boundary="error">
        <section className="ef-archive-error-card">
          <Network size={26} aria-hidden />
          <h1>地图加载失败</h1>
          <p>知识图谱暂时无法读取。请检查网络后重试。</p>
          <button type="button" className="ef-ui-btn ef-ui-btn--primary" onClick={() => void retry()} disabled={retrying}>{retrying ? "重试中…" : "重试"}</button>
          {retryMessage ? <small role="status">{retryMessage}</small> : null}
        </section>
      </main>
    );
  }

  if (!layout) {
    return (
      <main className="ef-archive" data-boundary="loading" data-layout-ms="pending">
        <section className="ef-archive-loading-card" role="status" aria-live="polite">
          <span className="ef-archive-loading-spinner" aria-hidden />
          <h1>正在生成地图</h1>
          <p>正在按知识关系计算三维布局，完成后会自动进入我的地图。</p>
          <small>{layoutCached ? "已读取缓存，正在准备画面…" : "首次进入需要计算一次，之后会直接命中缓存。"}</small>
        </section>
      </main>
    );
  }

  const personView: "me" | "person" | "compare" = selectedPeople.length > 1 ? "compare" : selectedPeople[0]?.id === "me" ? "me" : "person";
  const assistantDraft = draftActive && draftPlane;
  const canRenderMap = hasWebGL2();

  return (
    <main ref={mapRoot} onPointerDownCapture={event => {
      if (!searchPress.current) return;
      if (event.button === 0 && event.target instanceof HTMLCanvasElement && isRepeatPress(searchPress.current, event)) {
        event.stopPropagation();
        return;
      }
      searchPress.current = null;
    }} className="ef-archive" data-boundary={error ? "error" : !session ? "guest" : hasHistory ? "ready" : "empty"} data-focus={focusedCourse ? "course" : assistantDraft ? "draft" : selectedPeopleIds.length ? "person" : "default"} data-layout-ms={personLayout ? "ready" : undefined}>
      {canRenderMap ? <Suspense fallback={<div className="ef-atlas-loading">正在生成地图…</div>}>
        <ArchiveAtlasScene
          ref={sceneRef}
          nodes={model.nodes}
          edges={model.edges}
          basePositions={layout.positions}
          mode={sceneMode}
          modePositions={scenePositions}
          planePositions={scenePlanePositions}
          planeChapters={scenePlaneChapters}
          planeDependencies={scenePlaneDependencies}
          planeNodeIds={scenePlaneIds}
          planeTargetIds={scenePlaneTargetIds}
          planeCardSize={scenePlaneCardSize}
          people={selectedPeople}
          communities={communities}
          selectedId={selectedId}
          searchIds={searchOpen ? searchResults?.mapHitIds ?? [] : []}
          assistantIds={visibleAssistant.state === "searching" || visibleAssistant.state === "results" ? visibleAssistant.candidateIds : []}
          draftIds={visibleAssistant.draftIds}
          reducedMotion={reducedMotion}
          onSelectNode={(id) => { if (id) selectNode(id); else closeDetailOrFocus(); }}
          onLevelChange={setLevel}
          onZoomChange={setPercent}
          onActivatePlaneNode={(id) => { if (focusedCourse) selectNode(id); }}
          onBlank={closeDetailOrFocus}
          onReady={() => setSceneReady(true)}
          onResize={refitCurrentView}
        />
      </Suspense> : <div className="ef-atlas-loading" role="status">
        当前浏览器无法显示三维地图，仍可搜索学习点或从列表进入课程。
      </div>}

      {!session ? (
        <div className="ef-atlas-guest">
          <button type="button" className="ef-atlas-guest-login" onClick={() => navigate("/login", { state: authGateState(location) })}>登录</button>
          <button type="button" className="ef-atlas-guest-courses atlas-discover-trigger" aria-expanded={searchOpen} aria-controls="atlas-discover" onClick={searchOpen ? closeSearch : openSearch}>课程与搜索</button>
          <span><Lock size={11} aria-hidden />未登录 · 仅公开可见学习点</span>
        </div>
      ) : (
        <ArchivePeopleBar
          sessionName={session.name}
          people={people}
          selectedIds={selectedPeopleIds}
          searchExpanded={searchOpen}
          onToggleMe={toggleMe}
          onTogglePerson={togglePerson}
          onOpenPeople={() => setSocialOpen((value) => !value)}
          onOpenSearch={searchOpen ? closeSearch : openSearch}
        />
      )}

      <ArchiveNotificationsDialog open={notificationsOpen} onClose={closeNotifications} />

      {socialOpen && session ? (
        <ArchivePeopleSharePanel
          people={people}
          sessionName={session.name}
          collapsed={searchOpen || assistantOpen}
          onExpandStrip={() => { if (searchOpen) closeSearch(); if (assistantOpen) handleAssistantOpenChange(false); }}
          onClose={() => setSocialOpen(false)}
          onView={handlePersonSelect}
          onCompare={(person) => compareWithMe(person.id)}
        />
      ) : null}

      {personPanelOpen && !socialOpen ? (
        <ArchivePersonPanel
          model={model}
          people={selectedPeople}
          view={personView}
          sessionName={session?.name ?? "我"}
          collapsed={personPanelCollapsedForOverlay}
          onCollapse={() => setPersonPanelCollapsed(true)}
          onExpandStrip={() => { if (searchOpen) closeSearch(); if (assistantOpen) handleAssistantOpenChange(false); setPersonPanelCollapsed(false); }}
          onFocusCourse={focusCourse}
          onCompare={compareWithMe}
          onOpenPeople={() => setSocialOpen(true)}
          focusedCourseId={focusedCourse?.id}
          onOpenCourse={(id) => openCourse(id)}
        />
      ) : null}

      {searchOpen ? (
        <ArchiveSearchPanel
          catalog={catalog}
          pointContext={node=>archivePointContext(node,catalog,classPoints,classCatalog.counts)}
          pointFilter={mapLearning && session ? {value:filter,change:value=>{setSourceFilter(value);setLimit(20);},
            more:()=>setLimit(n=>n+20)} : undefined}
          guest={!session}
          belowStrip={searchYieldsPanel}
          query={query}
          results={searchResults}
          searching={false}
          onQueryChange={(value) => {
            setLimit(20);
            setQuery(value);
            const next = new URLSearchParams(searchParams);
            next.set("panel", "search");
            if (value) next.set("search", value); else next.delete("search");
            setSearchParams(next, { replace: true });
          }}
          onClose={closeSearch}
          onSelectNode={(id) => { selectNode(id); focusNodeCamera(id); }}
          onFocusCourse={(id, event) => {
            searchPress.current = event.detail ? {x: event.clientX, y: event.clientY, at: event.timeStamp} : null;
            focusCourse(id);
          }}
          onOpenCourse={openCourse}
          onSelectPerson={(person) => { closeSearch(); handlePersonSelect(person); }}
          onAskAssistant={(goal) => { closeSearch(); handleAssistantOpenChange(true); setSeedGoal({ key: `${Date.now()}`, goal }); }}
        />
      ) : null}

      {session && mapUnavailable && !issued && <div className="ef-archive-error-card" role="status">
        班级学习点未完整载入，暂时只显示其他可见内容。
        <button type="button" onClick={reloadMap}>重新加载班级学习点</button>
      </div>}
      {focusedCourse && !coursePlane && (
        <div className="ef-atlas-coursebar ef-atlas-pending ef-ui-glass ef-ui-glass--regular"
          style={{ left: "calc(50% + " + Math.round(leftInset / 2) + "px)", maxWidth: "calc(100% - " + (leftInset + 32) + "px)" }}>
          <div className="ef-atlas-coursebar-title">
            <span><b>{focusedCourse.title}</b>
              <small role={courseFailure ? "alert" : "status"}>
                {issued && issued.className + " · v" + issued.revision + " · "}
                {courseFailure || (focusedGraphData ? "正在排列章节…" : "正在读取课程…")}
              </small>
            </span>
          </div>
          {courseFailure && <button type="button" className="ef-atlas-primary"
            onClick={() => planeFailed ? retryLayout(n => n + 1) : issued ? edition.reload() : setRefreshToken(n => n + 1)}>
            重试
          </button>}
          <Button size="32" onClick={clearCourseFocus}>{canRenderMap ? "返回地图" : "关闭课程摘要"}</Button>
        </div>
      )}
      {focusedCourse && coursePlane ? <ArchiveCourseFocusBar chapters={scenePlaneChapters} course={focusedCourse} leftInset={leftInset}
        onOpen={(origin) => openCourse(focusedCourse.id, origin)} onClose={canRenderMap ? undefined : clearCourseFocus} /> : null}
      {assistantDraft && visibleAssistant.brief ? <ArchiveDraftFocusBar title={visibleAssistant.brief.goal} knowledgeCount={visibleAssistant.draftIds.length} weeks={plannedWeeks(visibleAssistant.brief.requestedAdjustments, visibleAssistant.draftIds.length)} leftInset={leftInset} /> : null}

      {practice && mapLearning && session?.userId===practice.actor && selectedNode?.id===practice.point &&
        selectedNode.scope==="global" && !focusedCourse && !assistantDraft &&
        <WorkflowCreateDialog personalPracticeName={`个人练习 · ${selectedNode.title}`}
          onClose={()=>setPractice(null)} onCreated={id=>navigate(`/works/${encodeURIComponent(id)}`,
            {state:{practiceReturnPoint:practice.point}})}/>}
      {selectedNode && !assistantDraft ? (
        <ArchiveNodePanel
          node={selectedNode}
          learningEntries={mapLearning && session && selectedNode.scope==="global"
            ? mapLearningEntries(selectedNode.id,applicationServices.microLearningRepository) : []}
          onPractice={session && !focusedCourse ? ()=>setPractice({actor:session.userId,point:selectedNode.id}) : undefined}
          onLearn={pathId=>{
            const current=applicationServices.microLearningRepository.listPathsForKnowledge(selectedNode.id,{mode:"learn"})
              .find(p=>p.id===pathId && p.status==="published" && p.scope==="global" && !p.courseId);
            if(!current)return;
            const entry=createMicroLearningNavigation(selectedNode.id,{pathId,revision:current.revision,standalone:true,returnTo:location.pathname+location.search});
            navigate(entry.to,{state:entry.state});
          }}
          pointEntries={pointEntriesFor(selectedNode)}
          classPoints={classPoints}
          onPointEntry={path=>navigate(path,{state:courseEntryState("archive",returnTo)})}
          model={{...model,courses:catalog}}
          edges={model.edges}
          topicName={communityByNode.get(selectedNode.id)?.name ?? "未分类"}
          learners={learners}
          onClose={() => selectNode(null)}
          onSelectNode={(id) => { selectNode(id); if (!focusedCourse) focusNodeCamera(id); }}
          onOpenCourse={(id,origin)=>openCourse(id,origin,selectedNode.id)}
          focusedCourseId={focusedCourse && courseNodeIds.has(selectedNode.id) ? focusedCourse.id : null}
          onOpenFocusCourse={focusedCourse ? (knowledgeId) => openCourse(focusedCourse.id, undefined, knowledgeId) : undefined}
        />
      ) : null}

      {canRenderMap && !focusedCourse && <ArchiveLevelChip level={level} onSelect={(next) => sceneRef.current?.zoomToLevel(next)} />}
      {canRenderMap && <SceneZoomToolbar
        className="ef-atlas-zoom ef-ui-glass ef-ui-glass--regular"
        percent={percent}
        disabled={error}
        onZoomIn={() => sceneRef.current?.zoomBy(0.82)}
        onZoomOut={() => sceneRef.current?.zoomBy(1.22)}
        onFit={() => {
          if (focusedCourse || assistantDraft) fitCourseInView("all");
          else sceneRef.current?.resetView();
        }}
        onFront={() => sceneRef.current?.frontView()}
      />}

      <div className="ef-atlas-legend ef-bottom-legend" aria-live="polite">
        {!session ? <span><i className="is-public" aria-hidden />公开可见学习点 {model.stats.totalNodes}</span> : null}
        {session && !selectedPeopleIds.length ? <span><i className="is-me" aria-hidden />我的知识 {model.stats.mine}</span> : null}
        {selectedPeople.length ? selectedPeople.map((person) => <span key={person.id}><i style={{ background: `var(--p-${person.accent})` }} aria-hidden />{person.name} {person.nodeIds.size}</span>) : null}
        {visibleAssistant.state === "results" || visibleAssistant.state === "searching" ? <span><i className="is-hit" aria-hidden />助手命中 {visibleAssistant.candidateIds.length}</span> : null}
        {searchOpen && searchResults ? <span><i className="is-hit" aria-hidden />搜索命中 {searchResults.mapHitIds.length}</span> : null}
      </div>

      {session ? (
        <AssistantRuntimeProvider session={session} scope={ASSISTANT_ARCHIVE_PANEL_SOURCE}>
          <ArchiveAssistantBridge
            session={session}
            model={model}
            context={context}
            seedGoal={seedGoal}
            open={assistantOpen}
            onOpenChange={handleAssistantOpenChange}
            onPresentation={handlePresentation}
            onOpenBrief={(briefMessageId, sessionId) => {
              const next = new URLSearchParams();
              if (sessionId) next.set("session", sessionId);
              next.set("object", "brief");
              next.set("objectMessageId", briefMessageId);
              navigate(`/?${next.toString()}`);
            }}
          />
        </AssistantRuntimeProvider>
      ) : (
        <div className="ef-archive-guest-assistant"><GuestAssistantCard onLogin={() => navigate("/login", { state: authGateState(location) })} onRegister={() => navigate("/register", { state: authGateState(location) })} /></div>
      )}

      {session ? <EduFlowAssistant context={surfaceContext} contextLabel="我的地图" ownedCapabilities={ARCHIVE_OWNED_CAPABILITIES} /> : null}

      {error ? (
        <div className="ef-atlas-error-banner" role="alert">
          <RefreshCcw size={15} aria-hidden />
          <span><b>地图加载失败 · 请检查网络</b><small>{lastGoodAt ? `上次缓存 ${new Date(lastGoodAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}` : "当前没有可用缓存"}</small></span>
          <button type="button" onClick={() => void retry()} disabled={retrying}>{retrying ? "重试中…" : "重试"}</button>
          {retryMessage ? <em>{retryMessage}</em> : null}
        </div>
      ) : null}

      {peopleError ? <p className="ef-archive-people-error" role="status">{peopleError}</p> : null}

      <span className="ef-atlas-sr-only">{model.stats.totalNodes} 个知识 · {model.stats.totalEdges} 条关系 · 布局不随选择改变</span>
    </main>
  );
}
