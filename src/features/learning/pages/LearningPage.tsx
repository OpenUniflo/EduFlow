import { assistantDraftText, practiceDraftAddress } from "@/features/course/practice/practiceDraftStorage";
import {assignedPracticePlaces,practiceAddressPath,practiceAdvice,type PracticeAdvice} from "@/features/course/path/platformNextPractice";
import { practiceDestination } from "@/shared/learning/practiceLink";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { courseMicroAsset } from "@/features/course/requiredMicro";
import { readAccountData } from "@/shared/browser/accountStore";
import { mentionDirectory } from "@/features/assistant/mentionDirectory";
import { searchBrowserAssistantMentions } from "@/features/assistant/browserAssistant";
import { browserAI, browserFirstRelease } from "@/shared/browser/release";
import { PanelRight } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { applicationServices, refreshLearnerState } from "@/app/services/applicationServices";
import { useAssistantRuntime } from "@/features/assistant/AssistantRuntimeContext";
import type { MockSession } from "@/features/auth/types";
import { userKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import { ConversationHistory } from "@/features/home/ConversationHistory";
import { HomeAssistantError, HomeConversation } from "@/features/home/HomeConversation";
import { MicroHostLayer, MicroHostProvider, useMicroHostController } from "@/features/home/MicroHost";
import { createMicroLearningNavigation, resolveMicroLearningReturnTarget } from "@/features/learning/micro/microLearning";
import { formatMicroParam, parseMicroParam, parseMicroView } from "@/features/home/microPresence";
import { MyPanel } from "@/features/home/MyPanel";
import { EMPTY_HOME_MAINLINE_CONFIG, type HomeMainlineConfig } from "@/features/home/HomeMainlineConfigRepository";
import { deriveHomeView, resolveHomeNextStep, type HomeNextStep } from "@/features/home/homeMainline";
import { courseEntryState } from "@/features/course/pages/courseEntry";
import { matchesPublishedEdition } from "@/features/course/runtime/courseRuntime";
import { buildHomeCourseProjection, type HomeMicroAsset } from "@/features/course/path/courseLearnerProjection";
import type { CourseRouteStepAction } from "@/features/course/path/CourseRoutePanel";
import { buildHomeAssistantContext } from "@/features/home/homeAssistantContext";
import { openPanelParams, openWorkspaceParams, removeWorkspaceParam } from "@/features/home/learningWorkspace";
import { isCoursePanel, panelKey, panelBackLabel, previousRightPanel, reduceRightPanel, initialRightPanelState, type CoursePanel, type RightPanel } from "@/features/home/rightPanel";
import { useClassRoute } from "@/features/home/useClassRoute";
import { courseOrigin, courseRouteEntry, rightPanelFromParams, rightPanelParams, setCourseOrigin } from "@/features/home/panelParams";
import { usePanelMaterial } from "@/features/home/usePanelMaterial";
import { ObjectPanelSwitch } from "@/features/home/ObjectPanelSwitch";
import { activePracticePanel,panelForTarget } from "@/features/home/panelForTarget";
import { ActiveAssistantObjectContext, activeObjectKey, type ActiveAssistantObject } from "@/features/assistant/activeObject";
import type { AssistantObjectTarget } from "@/features/assistant/objectTarget";
import { decodePracticeLink } from "@/shared/learning/practiceLink";
import { useReducedMotion } from "motion/react";
import { expandPanelFromRect, contractPanelToRect } from "@/shared/ui/panelMorph";
import type { NavigationDecision,NavigationPlan } from "@/shared/learning/navigation";
import type { AssistantCardActions } from "@/features/assistant/cards/AssistantCardView";
import { HomeComposer, type ComposerAttachment, type ComposerExtras } from "@/shared/ui/HomeComposer";
import { uploadEvidence } from "@/features/evidence/evidenceClient";
import { attachmentCountMessage, attachmentFileError, attachmentRoom } from "@/shared/assistant/attachments";
import { shouldHandleShellEscape } from "@/shared/ui/escapeLayer";
import "@/features/home/home.css";

type PracticeWorkspace = Extract<RightPanel, { kind: "practice" }>;

export function LearningPage({ session, onLogout: _onLogout }: { session: MockSession; onLogout(): void }) {
  const navigate = useNavigate();
  const location = useLocation();
  const assistant = useAssistantRuntime();
  const [searchParams, setSearchParams] = useSearchParams();
  const [starter, setStarter] = useState(() => searchParams.get("starter")?.slice(0, 240) || "");
  useEffect(() => {
    if (!searchParams.has("starter") || assistant.loading) return;
    setSearchParams(prev => { const next = new URLSearchParams(prev); next.delete("starter"); return next; }, {replace: true});
  }, [assistant.loading, searchParams, setSearchParams]);
  const [panelHistory, dispatchRightPanel] = useReducer(reduceRightPanel, searchParams, params => {
    const state = initialRightPanelState(rightPanelFromParams(params));
    if (isCoursePanel(state.current) && params.get("from") === "my") return { ...state, history: [{ kind: "my" as const }] };
    const origin = courseOrigin(params, state.current);
    if (origin && state.current.kind === "practice") return {
      ...state, history: origin.fromMy ? [{ kind: "my" as const }, origin.course] : [origin.course]
    };
    return state;
  });
  const [returning, setReturning] = useState<CoursePanel>();
  const messageOrigin = useRef(searchParams.get("fromMessage"));
  const rightPanel = panelHistory.current;
  const previousPanel = previousRightPanel(panelHistory);
  const [practiceCache, setPracticeCache] = useState<PracticeWorkspace | null>(null);
  const [routeMode, setRouteMode] = useState<"side" | "page">("side");
  const [panelOrigin, setPanelOrigin] = useState<DOMRect | null>(null);
  const [dismissedObjectKey, setDismissedObjectKey] = useState<string | null>(null);
  const reducedMotion = Boolean(useReducedMotion());
  const practicePanelRef = useRef<HTMLDivElement>(null);
  const practiceClosing = useRef<symbol | null>(null);
  const panelOpen = rightPanel.kind === "my";
  const routePanelOpen = isCoursePanel(rightPanel);
  const classroom = useClassRoute(session, rightPanel);
  const routeCourseId = rightPanel.kind === "route" ? rightPanel.courseId : null;
  const knowledgeNodeId = rightPanel.kind === "knowledge" ? rightPanel.nodeId : null;
  const knowledgePanelOpen = Boolean(knowledgeNodeId);
  const materialPanel = rightPanel.kind === "material" ? rightPanel : null;
  const recordsPanelOpen = rightPanel.kind === "records";
  const briefPanel = rightPanel.kind === "brief" ? rightPanel : null;
  const routePageOpen = routePanelOpen && routeMode === "page";
  const workspace: PracticeWorkspace | null = rightPanel.kind === "practice" ? rightPanel : null;
  const [config, setConfig] = useState<HomeMainlineConfig>(EMPTY_HOME_MAINLINE_CONFIG);
  const [revision, setRevision] = useState(0);
  const [navigationDecision, setNavigationDecision] = useState<NavigationPlan | null>(null);
  const [decisionForRoute, setRouteDecision] = useState<NavigationDecision | null>(null);
  const narrow = useMediaQuery("(max-width: 900px)");
  const historyPreferenceKey = `eduflow:home:history:${session.userId}`;
  const [historyPreference, setHistoryPreference] = useState(() => readHistoryPreference(historyPreferenceKey));
  const [historyOpen, setHistoryOpen] = useState(() => !window.matchMedia("(max-width: 900px)").matches && readHistoryPreference(historyPreferenceKey));
  const [historyAutoClosed, setHistoryAutoClosed] = useState(false);
  const historyStageRef = useRef<HTMLDivElement>(null);
  const manualHistoryDuringPanel = useRef(false);
  const urlSessionApplied = useRef<string | null>(null);
  const urlSessionSelecting = useRef(false);
  const practiceParam = searchParams.get("practice");
  const microParam = searchParams.get("micro");
  const panelToggleRef = useRef<HTMLButtonElement>(null);
  const panelTriggerRef = useRef<HTMLElement | null>(null);
  const panelLayoutGraceUntil = useRef(0);
  const objectPanelRef = useRef<HTMLDivElement>(null);
  const resolvedPracticeParam = useRef<string | null>(null);
  const resolvedMicroParam = useRef<string | null>(null);
  const microHost = useMicroHostController({
    session,
    conversationKey: assistant.activeSessionId ?? null
  });
  const microForm = microHost.presence?.form ?? "closed";
  // Immersive is a modal over the form it came from. Keep that form's layout
  // (including a side slot's reserved width) so opening/closing the dialog
  // never animates the history column or reflows the page behind the scrim.
  const microLayoutForm = microForm === "focus" ? microHost.presence?.returnForm ?? "inline" : microForm;
  const sideMicro = microLayoutForm === "side";
  const microPanel = useMemo<Extract<RightPanel, { kind: "micro" }> | null>(() => {
    const presence = microHost.presence;
    if (!presence || microLayoutForm !== "side") return null;
    return {
      kind: "micro",
      pathId: presence.pathId,
      knowledgeId: presence.knowledgeId,
      ...(presence.courseId ? { courseId: presence.courseId } : {}),
      ...(presence.cardKey ? { cardKey: presence.cardKey } : {})
    };
  }, [microHost.presence, microLayoutForm]);
  const microPanelKey = microPanel ? panelKey(microPanel) : null;
  const previousMicroPanelKey = useRef<string | null>(null);
  const sideMicroVisible = rightPanel.kind === "micro" && Boolean(microPanel);
  const panelVisible = rightPanel.kind !== "none" || sideMicro;

  useEffect(() => {
    try { window.localStorage.setItem(historyPreferenceKey, historyPreference ? "1" : "0"); } catch { /* storage may be unavailable */ }
  }, [historyPreference, historyPreferenceKey]);

  // Narrow screens always start with the history drawer closed; on a wide
  // screen the learner's own preference returns (unless a panel auto-closed it).
  useEffect(() => {
    if (narrow) { setHistoryOpen(false); setHistoryAutoClosed(false); return; }
    setHistoryOpen(historyPreference && !historyAutoClosed);
  }, [narrow, historyPreference, historyAutoClosed]);

  useEffect(() => {
    if (!routePanelOpen) setRouteMode("side");
  }, [routePanelOpen]);

  // Closing every right panel restores an auto-collapsed history column, but
  // never a column the learner collapsed on purpose.
  useEffect(() => {
    if (panelVisible) return;
    manualHistoryDuringPanel.current = false;
    setHistoryAutoClosed(false);
  }, [panelVisible]);

  // A right panel may leave the conversation under 640px. Check the real
  // conversation column after layout; a manual expand during that panel wins.
  useLayoutEffect(() => {
    if (narrow || !panelVisible) return;
    const stage = historyStageRef.current;
    if (!stage) return;
    let timer = 0;
    const fit = () => {
      if (!historyOpen || manualHistoryDuringPanel.current) return;
      // Opening a panel first measures and grows it from the card's current
      // rectangle. The history column collapses only after that morph, so the
      // card never moves underneath the panel's start position (M-07).
      const wait = panelLayoutGraceUntil.current - performance.now();
      if (wait > 0) {
        if (!timer) timer = window.setTimeout(() => { timer = 0; fit(); }, Math.ceil(wait) + 16);
        return;
      }
      const timeline = stage.querySelector<HTMLElement>(".ef-home-timeline");
      const width = timeline?.getBoundingClientRect().width ?? stage.clientWidth;
      if (width < 640) { setHistoryOpen(false); setHistoryAutoClosed(true); }
    };
    fit();
    // The panel's box and the conversation column commit in different frames.
    const observer = new ResizeObserver(fit);
    observer.observe(stage);
    return () => { window.clearTimeout(timer); observer.disconnect(); };
  }, [panelVisible, narrow, historyOpen, rightPanel.kind, sideMicro]);

  const sessionParam = searchParams.get("session");
  useEffect(() => {
    if (assistant.loading) return;
    if (!sessionParam) { urlSessionApplied.current = null; return; }
    if (sessionParam === urlSessionApplied.current) return;
    urlSessionApplied.current = sessionParam;
    if (sessionParam === assistant.activeSessionId) return;
    urlSessionSelecting.current = true;
    void assistant.selectSession(sessionParam).finally(() => { urlSessionSelecting.current = false; });
  }, [assistant.activeSessionId, assistant.loading, assistant.selectSession, sessionParam]);

  useEffect(() => {
    let live = true;
    void applicationServices.homeMainlineConfigRepository.load().then((value) => { if (live) { setConfig(value); } });
    return () => { live = false; };
  }, []);

  useEffect(() => applicationServices.learningProgressRepository.subscribe(() => setRevision((value) => value + 1)), []);
  useEffect(() => applicationServices.userKnowledgeRepository.subscribe(() => setRevision((value) => value + 1)), []);
  useEffect(() => applicationServices.microLearningRepository.subscribe(() => setRevision((value) => value + 1)), []);

  // A restored practice panel needs its object cache before the shell mounts.
  useEffect(() => {
    if (rightPanel.kind === "practice" && (!practiceCache || panelKey(practiceCache)!==panelKey(rightPanel)))setPracticeCache(rightPanel);
  }, [practiceCache, rightPanel]);

  // Deep links and browser Back can all change the address
  // without remounting Home. Consume an incoming panel before writing anything
  // back. Session and panel share one replace so neither drops the other's keys.
  const addressedPanel = useMemo(() => rightPanelFromParams(searchParams), [searchParams]);
  const addressedKey = panelKey(addressedPanel);
  const activeKey = panelKey(rightPanel);
  const lastAddress = useRef({ addressedKey, activeKey });
  useLayoutEffect(() => { practiceClosing.current = null; }, [activeKey]);
  useEffect(() => {
    const previous = lastAddress.current;
    lastAddress.current = { addressedKey, activeKey };
    if (previous.addressedKey !== addressedKey && previous.activeKey === activeKey && addressedKey !== activeKey) {
      const origin = courseOrigin(searchParams, addressedPanel);
      if (addressedPanel.kind === "practice" && origin) {
        if (origin.fromMy) dispatchRightPanel({ type: "open-my" });
        dispatchRightPanel({ type: "open-panel", panel: origin.course });
      } else if (isCoursePanel(addressedPanel) && searchParams.get("from") === "my" && rightPanel.kind !== "my") {
        dispatchRightPanel({ type: "open-my" });
      }
      dispatchRightPanel(addressedPanel.kind === "none" ? { type: "close" } : { type: "open-panel", panel: addressedPanel });
      return;
    }
    const next = rightPanelParams(searchParams, rightPanel);
    if (rightPanel.kind === "practice" && previousPanel.kind === "route" && previousPanel.courseId === rightPanel.courseId) {
      setCourseOrigin(next, previousPanel, panelHistory.history[panelHistory.history.length - 2]?.kind === "my");
    } else if (rightPanel.kind === "my") {
      const origin = courseOrigin(searchParams, rightPanel);
      if (origin) setCourseOrigin(next, origin.course, true);
    }
    if (isCoursePanel(rightPanel)) {
      if (previousPanel.kind === "my") {
        next.set("from", "my");
        setReturning(rightPanel);
      }
      else if (messageOrigin.current) next.set("fromMessage", messageOrigin.current);
    }
    if (!assistant.loading && !urlSessionSelecting.current && (!sessionParam || urlSessionApplied.current === sessionParam)) {
      if (assistant.activeSessionId) next.set("session", assistant.activeSessionId);
      else next.delete("session");
    }
    // Query order is immaterial. An extra replace would discard navigation
    // state and make Back/refresh noisy for addresses containing both fields.
    const current = new URLSearchParams(searchParams);
    current.sort();
    next.sort();
    if (next.toString() !== current.toString()) navigate({ search: next.toString(), hash: location.hash }, { replace: true, state: location.state });
  }, [location.hash, location.state, addressedKey, addressedPanel, activeKey, rightPanel, previousPanel, panelHistory.history, searchParams, sessionParam, assistant.activeSessionId, assistant.loading, navigate]);

  const records = useMemo(() => applicationServices.userKnowledgeRepository.getUserKnowledge(session.userId), [revision, session.userId]);
  const graph = useMemo(() => applicationServices.knowledgeRepository.getVisibleGraph(userKnowledgeAccess(session.userId)), [revision, session.userId]);
  const runtimes = useMemo(() => applicationServices.courseRepository.listCourseRuntimes(), [revision]);
  const activeCourses = useMemo(() => runtimes.flatMap((runtime) => {
    const state = applicationServices.learningProgressRepository.getCourseState(session.userId, runtime.course.id);
    return state.isActive ? [{ runtime, state }] : [];
  }).sort((left, right) => (right.state.updatedAt ?? "").localeCompare(left.state.updatedAt ?? "") || left.runtime.course.title.localeCompare(right.runtime.course.title)), [runtimes, revision, session.userId]);

  const starterRuntime = config.starterCourseId ? applicationServices.courseRepository.getCourse(config.starterCourseId) : undefined;
  const focusRuntime = activeCourses[0]?.runtime ?? starterRuntime;
  const focusCourseId = focusRuntime?.course.id;
  const runtime = routeCourseId ? applicationServices.courseRepository.getCourse(routeCourseId) : undefined;
  const routeRuntime = rightPanel.kind === "route" && !runtime?.course.classScoped &&
    (!rightPanel.edition || (coursePreviewEnabled ? matchesPublishedEdition(runtime, session.userId, [rightPanel.edition])
      : runtime?.revision === rightPanel.edition)) ? runtime : undefined;
  const routeDecision = routeRuntime && decisionForRoute?.courseId === routeCourseId &&
    (!decisionForRoute.courseRevision || decisionForRoute.courseRevision === routeRuntime.revision) ? decisionForRoute : null;
  const routeCourseState = routeCourseId && routeRuntime
    ? applicationServices.learningProgressRepository.getCourseState(session.userId, routeCourseId)
    : undefined;

  useEffect(() => {
    if (!focusCourseId) { setNavigationDecision(null); return; }
    let live = true;
    setNavigationDecision(null);
    void applicationServices.learnerStateService.inspectNavigation(focusCourseId)
      .then((decision) => { if (live) setNavigationDecision(decision); })
      .catch(() => { if (live) setNavigationDecision(null); });
    return () => { live = false; };
  }, [focusCourseId, revision,session.userId]);

  useEffect(() => {
    setRouteDecision(null);
    if (!routePanelOpen || !routeCourseId || !routeRuntime) return;
    let live = true;
    let request = 0;
    const refreshRoute = () => {
      const generation = ++request;
      void applicationServices.learnerStateService.getNavigation(routeCourseId)
        .then((decision) => { if (live && generation === request) setRouteDecision(decision); })
        .catch(() => { if (live && generation === request) setRouteDecision(null); });
    };
    refreshRoute();
    window.addEventListener("focus", refreshRoute);
    return () => { live = false; window.removeEventListener("focus", refreshRoute); };
  }, [routePanelOpen, routeCourseId,routeRuntime, revision,session.userId]);

  const graphTitles = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node.title])), [graph.nodes]);
  const routeProjection = useMemo(() => {
    if (!routeRuntime || !routeCourseState) return null;
    return projectHomeCourse(routeRuntime, routeCourseState, records, graphTitles, graph, routeDecision);
  }, [graph, graphTitles, records, routeCourseState, routeDecision, routeRuntime]);

  const nextStep = useMemo(() => {
    if (!navigationDecision || !focusRuntime) return null;
    const action = navigationDecision.nextAction;
    const micro = action.nodeId
      ? applicationServices.microLearningRepository.getPath(action.nodeId, {
          courseId: focusRuntime.course.id,
          mode: "learn",
          ...(action.resourceKind === "micro" && action.resourceId ? { pathId: action.resourceId } : {})
        })
      : null;
    return resolveHomeNextStep({ decision: navigationDecision, runtime: focusRuntime, microTitle: micro?.title, microMinutes: micro?.estimatedMinutes });
  }, [focusRuntime, navigationDecision]);

  const routeNext = useMemo(() => {
    if (!routeRuntime || !routeDecision || routeDecision.courseId !== routeRuntime.course.id) return null;
    const action = routeDecision.nextAction;
    const micro = action.resourceKind === "micro" && action.nodeId && action.resourceId
      ? applicationServices.microLearningRepository.getPath(action.nodeId, {courseId: routeDecision.courseId, mode:"learn", pathId:action.resourceId})
      : undefined;
    const step = resolveHomeNextStep({decision:routeDecision, runtime:routeRuntime, microTitle:micro?.title, microMinutes:micro?.estimatedMinutes});
    const edition = coursePreviewEnabled ? routeDecision.courseRevision ?? routeRuntime.revision : undefined;
    if (step?.kind === "reading" && step.nodeId) return {
      title: step.title,
      href: "/courses/" + encodeURIComponent(step.courseId) + "?" + new URLSearchParams({node: step.nodeId, ...(edition ? {edition} : {})})
    };
    if (!step || !action.resourceId) return null;
    const resourceId = action.resourceId;
    if (step.kind === "micro" && micro) return {title:step.title, run:() => { void openMicroInConversation(step); }};
    if (step.kind === "practice"){
      const chapter=rightPanel.kind==="route"?rightPanel.chapterId:undefined;
      const placed=chapter && step.nodeId && assignedPracticePlaces(routeRuntime,resourceId,step.nodeId).some(p=>p.chapterId===chapter);
      const advice=coursePreviewEnabled && routeRuntime.course.courseType!=="personal"?
        practiceAdvice(routeDecision,placed?{chapterId:chapter}:undefined):undefined;
      const href = advice ? practiceAddressPath(step.courseId, resourceId, advice)
        : practiceDestination({kind:"platform",courseId:step.courseId,assignmentId:resourceId,revision:edition});
      return {title:step.title,href,run:()=>{void openPractice(step.courseId,resourceId,step.title,undefined,undefined,advice);}};
    }
    if (step.kind === "material") return {title:step.title, run:() => dispatchRightPanel({type:"open-material", courseId:step.courseId,materialId:resourceId,
      revision:edition})};
    return null;
  }, [routeRuntime, routeDecision, revision,rightPanel]);
  const panelMaterial = usePanelMaterial(rightPanel, session.userId);
  const activeObject = useMemo<ActiveAssistantObject | null>(() => {
    const presence = microHost.presence;
    if (presence && presence.form !== "closed") {
      const inlineMounted = presence.cardKey
        ? Boolean(microHost.cardSlot(presence.pathId, presence.cardKey))
        : Boolean(microHost.slotOwner(presence.pathId));
      if (presence.form === "inline" && !inlineMounted) return null;
      const path = applicationServices.microLearningRepository.getPath(presence.knowledgeId, {
        mode: "learn",
        pathId: presence.pathId,
        ...(presence.courseId ? { courseId: presence.courseId } : {})
      });
      return {
        kind: "micro",
        pathId: presence.pathId,
        knowledgeId: presence.knowledgeId,
        ...(presence.courseId ? { courseId: presence.courseId } : {}),
        title: path?.title ?? "小练习"
      };
    }
    if (rightPanel.kind === "knowledge") {
      const node = applicationServices.knowledgeRepository.getNode(rightPanel.nodeId, userKnowledgeAccess(session.userId));
      return { kind: "knowledge", nodeId: rightPanel.nodeId, title: node?.title ?? "学习点" };
    }
    if (rightPanel.kind === "practice") {
      return activePracticePanel(rightPanel,searchParams.get("actionRunId") || undefined);
    }
    if (rightPanel.kind === "route" && routeRuntime) return { kind: "route", courseId: rightPanel.courseId, title: routeRuntime.course.title };
    if (rightPanel.kind === "class-route" && classroom.data && coursePreviewEnabled) {
      return { kind: "class-route", classEntryId: rightPanel.deliveryId, title: classroom.data.title + " · " + classroom.data.subtitle };
    }
    if (rightPanel.kind === "material") {
      return panelMaterial ? { ...rightPanel, title: panelMaterial.material.title } : null;
    }
    if (rightPanel.kind === "records") return { kind: "records", title: "学习记录" };
    if (rightPanel.kind === "brief") {
      const message = assistant.messages.find((item) => item.id === rightPanel.messageId);
      const brief = message?.structuredContent?.type === "course_creation_brief" ? message.structuredContent : null;
      return { kind: "brief", messageId: rightPanel.messageId, title: brief?.goal ?? "课程简介" };
    }
    return null;
  }, [assistant.messages, microHost.cardSlot, microHost.presence, microHost.slotOwner, microHost.slotVersion, panelMaterial, rightPanel, routeRuntime, classroom.data, searchParams, revision]);
  const activeObjectIdentity = activeObjectKey(activeObject);
  const objectContextVisible = Boolean(activeObject) && activeObjectIdentity !== dismissedObjectKey;
  const contexts = objectContextVisible && activeObject ? [{ id: "active-object", label: activeObject.title }] : [];

  const hasLearningRecord = records.some((record) => record.status !== "explore");
  const hasConversation = assistant.chatMessages.length > 0 || Boolean(assistant.activeSessionId) || assistant.sessions.length > 0;
  const view = deriveHomeView({ hasLearningRecord, hasConversation });
  useEffect(() => {
    if (!microParam) { resolvedMicroParam.current = null; return; }
    const input = parseMicroParam(microParam);
    if (!input) return;
    const path = applicationServices.microLearningRepository.getPath(input.knowledgeId, {
      mode: "learn",
      pathId: input.pathId,
      ...(input.courseId ? { courseId: input.courseId } : {})
    });
    const origin = location.state?.microAddress === microParam ? location.state : undefined;
    if (origin?.microRevision && String(path?.revision) !== origin.microRevision) {
      // A minimized published path must still resolve to the issued version.
      const target = createMicroLearningNavigation(input.knowledgeId, {
        courseId:input.courseId, pathId:input.pathId, revision:Number(origin.microRevision),
        standalone:!input.courseId, returnTo:resolveMicroLearningReturnTarget(origin,input.courseId)
      });
      navigate(target.to, { replace:true, state:origin });
      return;
    }
    if (!path || resolvedMicroParam.current === microParam) return;
    // Resolve an inline address against the loaded conversation before moving the runner.
    const view = parseMicroView(searchParams.get("view")) ?? "inline";
    if (view === "inline" && (assistant.loading || (sessionParam && sessionParam !== assistant.activeSessionId && !assistant.error))) return;
    const cardKey = searchParams.get("card") ?? undefined;
    // History stores card references. A loaded conversation may still be resolving
    // its references into the DOM slots that can receive the running exercise.
    const restore = () => {
      const pending = cardKey ? '[data-pending-micro-card="' + CSS.escape(cardKey) + '"]' : "[data-pending-micro-card]";
      if (view === "inline" && document.querySelector(pending)) return false;
      resolvedMicroParam.current = microParam;
      dispatchRightPanel({ type: "close" });
      if (searchParams.has("panel") || searchParams.has("practice")) {
        const next = new URLSearchParams(searchParams);
        next.delete("panel");
        next.delete("practice");
        setSearchParams(next, { replace: true });
      }
      microHost.open({ ...input, ...(cardKey ? { cardKey } : {}) }, view);
      return true;
    };
    if (restore()) return;
    const observer = new MutationObserver(() => { if (restore()) observer.disconnect(); });
    observer.observe(document.querySelector(".ef-home") ?? document.body, {childList: true, subtree: true});
    return () => observer.disconnect();
  }, [microParam, location.state, navigate, revision, searchParams, setSearchParams, microHost.open, assistant.loading, assistant.activeSessionId, assistant.error, sessionParam, assistant.chatMessages]);

  // One address for the one running instance: form and path are shareable, and
  // an immersive reload restores the dialog. Closed removes the address.
  useEffect(() => {
    const presence = microHost.presence;
    if (!presence) return;
    const value = presence.form === "closed" ? null : formatMicroParam(presence);
    // The form and the owning conversation card are part of the address, so a
    // reload restores the same card (inline), side workspace or immersive form.
    const view = presence.form === "closed" ? null : presence.form;
    const card = presence.form === "closed" ? null : presence.cardKey ?? null;
    const currentMicro = searchParams.get("micro");
    const currentView = searchParams.get("view");
    const currentCard = searchParams.get("card");
    if (value === currentMicro && view === currentView && card === currentCard) return;
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set("micro", value);
      if (view) next.set("view", view); else next.delete("view");
      if (card) next.set("card", card); else next.delete("card");
    } else { next.delete("micro"); next.delete("view"); next.delete("card"); }
    // Keep the applied value while a close is clearing the address. Resetting
    // it here lets a stale render re-open the path (especially a just-completed
    // immersive dialog) before `microParam` becomes null. The null branch above
    // clears it once the address is actually gone.
    const nextMicro = next.get("micro");
    if (nextMicro) resolvedMicroParam.current = nextMicro;
    const state = nextMicro && nextMicro === location.state?.microAddress ? location.state : undefined;
    setSearchParams(next, { replace: true, state });
  }, [location.state, microHost.presence, searchParams, setSearchParams]);

  // The side Micro is one panel kind in the same history stack as My, the
  // route and a task. MicroHost still owns its presence; this effect only keeps
  // the panel stack in sync so Back can restore the running practice.
  useEffect(() => {
    if (!microPanel) {
      previousMicroPanelKey.current = null;
      if (rightPanel.kind === "micro") dispatchRightPanel({ type: "close" });
      return;
    }
    if (previousMicroPanelKey.current === microPanelKey) {
      if (rightPanel.kind === "none") dispatchRightPanel({ type: "open-micro", panel: microPanel });
      return;
    }
    previousMicroPanelKey.current = microPanelKey;
    dispatchRightPanel({ type: "open-micro", panel: microPanel });
  }, [microPanel, microPanelKey, rightPanel.kind]);

  useEffect(() => {
    if (!practiceParam) { resolvedPracticeParam.current = null; return; }
    if (resolvedPracticeParam.current === practiceParam) return;
    const link = decodePracticeLink(practiceParam);
    if (!link) return;
    const { courseId, assignmentId } = link;
    const runtime = applicationServices.courseRepository.getCourse(courseId);
    const assignment = runtime?.assignments.find((item) => item.id === assignmentId);
    if (runtime && assignment) {
      setSearchParams((current) => {
        if (!current.has("panel")) return current;
        const next = new URLSearchParams(current);
        next.delete("panel");
        return next;
      }, { replace: true });
      const panel = { kind: "practice" as const, courseId, assignmentId, title: assignment.title,
        ...(coursePreviewEnabled?{revision:runtime.revision}:{}) };
      setPracticeCache(panel);
      dispatchRightPanel({ type: "open-practice", panel });
      resolvedPracticeParam.current = practiceParam;
    }
  }, [practiceParam, runtimes]);

  // One Escape path for every Object Shell. A modal layer — native dialog or
  // an aria-modal overlay such as a submit/withdraw confirmation — owns the
  // key and closes itself; the shell behind it stays open. This is checked at
  // keydown time, so listener registration order cannot close the panel first.
  useEffect(() => {
    if (!panelVisible && !workspace && microForm === "closed") return;
    function onKeyDown(event: KeyboardEvent) {
      if (!shouldHandleShellEscape(event)) return;
      if (microForm === "focus") return;
      if (microForm === "side") { microHost.close(); return; }
      if (workspace) { closeWorkspace(); return; }
      if (rightPanel.kind !== "none") { closeActivePanel(); return; }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeActivePanel, closeWorkspace, microForm, microHost.close, panelVisible, rightPanel.kind, workspace]);

  function assistantContext() {
    const presence = microHost.presence;
    const microWorkspace = presence
      ? { kind: "micro" as const, pathId: presence.pathId, knowledgeId: presence.knowledgeId, ...(presence.courseId ? { courseId: presence.courseId } : {}) }
      : null;
    return buildHomeAssistantContext({
      selectedCourseId: routePanelOpen ? undefined : focusCourseId,
      currentKnowledgeId: routePanelOpen ? undefined : nextStep?.knowledgeId,
      workspace: microWorkspace ?? workspace,
      removedContextIds: [],
      activeObject,
      objectContextVisible
    });
  }

  const [planningGoal, setPlanningGoal] = useState(false);
  const [freshDraft, setFreshDraft] = useState("");
  const [freshAttachments, setFreshAttachments] = useState<ComposerAttachment[]>([]);
  const [freshAttachmentError, setFreshAttachmentError] = useState("");

  async function addFreshFiles(files: File[]) {
    setFreshAttachmentError("");
    const room = attachmentRoom(freshAttachments.filter((attachment) => !attachment.uploading).length);
    if (room <= 0) { setFreshAttachmentError(attachmentCountMessage()); return; }
    const accepted: Array<{ file: File; key: string }> = [];
    for (const file of files.slice(0, room)) {
      const fileError = attachmentFileError(file);
      if (fileError) { setFreshAttachmentError(fileError); continue; }
      accepted.push({ file, key: `upload:${crypto.randomUUID()}` });
    }
    if (!accepted.length) return;
    setFreshAttachments((current) => [...current, ...accepted.map(({ file, key }) => ({ id: key, name: file.name, uploading: true }))]);
    for (const { file, key } of accepted) {
      try {
        const sourceId = browserAI ? key : await uploadEvidence(file, {});
        const localText = browserAI ? (await file.text()).slice(0, 7000) : undefined;
        setFreshAttachments((current) => current.map((attachment) => attachment.id === key ? { id: sourceId, name: file.name, ...(localText === undefined ? {} : { localText }) } : attachment));
      } catch (uploadFailure) {
        setFreshAttachments((current) => current.filter((attachment) => attachment.id !== key));
        setFreshAttachmentError(uploadFailure instanceof Error ? uploadFailure.message : "文件上传失败，请重试。");
      }
    }
  }

  async function send(message: string, extras?: ComposerExtras & { attachments?: ComposerAttachment[] }) {
    if (planningGoal && !extras?.attachments?.length && !extras?.mentions?.length && !extras?.links?.length) {
      const result = await assistant.planGoal(message, assistantContext());
      if (result.ok && result.status !== "needs_clarification") setPlanningGoal(false);
      return result.ok;
    }
    setStarter("");
    let draft: { note?: string; link?: string } | undefined;
    if (objectContextVisible && activeObject?.kind === "practice" && rightPanel.kind === "practice"
        && !rightPanel.attemptId && !microHost.presence) {
      try {
        const runtime = applicationServices.courseRepository.getCourse(activeObject.courseId);
        if (runtime?.assignments.some(item => item.id === activeObject.assignmentId) && runtime.revision===activeObject.revision) {
          const { key } = practiceDraftAddress({
            account: session.userId, course: activeObject.courseId, task: activeObject.assignmentId,
            revision: runtime.revision, action: searchParams.get("actionRunId") || undefined,
            versioned: coursePreviewEnabled && !browserFirstRelease,
          });
          const parsed = browserFirstRelease
            ? await readAccountData(session.userId, key)
            : JSON.parse(window.sessionStorage.getItem(key) ?? "null");
          draft = assistantDraftText(parsed, objectContextVisible);
        }
      } catch { /* an unsaved draft is optional context, never authority */ }
    }
    return assistant.send(message, assistantContext(), {
      ...(extras?.attachments?.length ? { attachments: extras.attachments.map((attachment) => ({ id: attachment.id, name: attachment.name, localText: attachment.localText })) } : {}),
      ...(extras?.mentions?.length ? { mentions: extras.mentions.map((mention) => mention.value) } : {}),
      ...(extras?.links?.length ? { links: extras.links } : {}),
      ...(draft ? { draft } : {})
    });
  }

  const openPanelRef = useRef<(detail: Record<string, unknown>) => void>(() => undefined);
  useEffect(() => {
    const handler = (event: Event) => openPanelRef.current((event as CustomEvent<Record<string, unknown>>).detail ?? {});
    window.addEventListener("eduflow:open-panel", handler);
    return () => window.removeEventListener("eduflow:open-panel", handler);
  }, []);
  openPanelRef.current = (detail) => {
    const panel = String(detail.panel ?? "");
    const courseId = typeof detail.courseId === "string" ? detail.courseId : focusCourseId;
    if (panel === "assignment") {
      const assignmentId = typeof detail.assignmentId === "string" ? detail.assignmentId : undefined;
      const runtime = runtimes.find((item) => item.course.id === courseId);
      const assignment = assignmentId ? runtime?.assignments.find((item) => item.id === assignmentId) : undefined;
      if (courseId && assignmentId && (assignment || detail.revision!==undefined)) {
        openObject({ kind: "practice", courseId, assignmentId,
          ...(typeof detail.revision==="string"?{revision:detail.revision}:coursePreviewEnabled?{revision:""}:{}) });
        return;
      }
    }
    if (panel === "route" && courseId) { openObject({ kind: "route", courseId }); return; }
    if (panel === "material" && courseId && typeof detail.materialId === "string") {
      openObject({ kind: "material", courseId, materialId: detail.materialId, ...(typeof detail.revision === "string" ? {revision: detail.revision} : {}), ...(typeof detail.segmentId === "string" ? { segmentId: detail.segmentId } : {}) });
      return;
    }
    if (panel === "records") { openObject({ kind: "records" }); return; }
    if (panel === "my") { setPanel(true); return; }
    if (panel === "map") {
      const nodeId = typeof detail.nodeId === "string" ? detail.nodeId : undefined;
      if (nodeId) openObject({ kind: "knowledge", nodeId });
      else setPanel(true);
    }
  };

  const cardActions: AssistantCardActions = {
    openObject: (target, origin, trigger) => openObject(target, origin, trigger),
    useCourse: (planningMessageId, courseId, context) => assistant.useExistingCourse(planningMessageId, courseId, context),
    refineGoal: (planningMessageId, refinement, context) => assistant.refineGoal(planningMessageId, refinement, context),
    prepareBrief: (planningMessageId, input, context) => assistant.prepareCourseBrief({ planningMessageId, ...input }, context)
  };

  /** The one card action: open the object it names in the shared Object Shell. */
  function openObject(target: AssistantObjectTarget, origin?: DOMRect, trigger?: HTMLElement | null) {
    panelTriggerRef.current = trigger ?? null;
    messageOrigin.current = trigger?.closest<HTMLElement>("[data-message-id]")?.dataset.messageId ?? null;
    setPanelOrigin(origin ?? null);
    setDismissedObjectKey(null);
    panelLayoutGraceUntil.current = performance.now() + 500;
    const nextPanel = panelForTarget(target);
    if (nextPanel.kind === "route") {
      const focusNodeId = nextPanel.nodeId ?? firstNodeForChapter(nextPanel.courseId, nextPanel.chapterId);
      showRoutePanel({ ...nextPanel, nodeId: focusNodeId }, origin);
      return;
    }
    if (nextPanel.kind === "practice") {
      const runtime = runtimes.find((item) => item.course.id === nextPanel.courseId);
      const assignment = runtime?.assignments.find((item) => item.id === nextPanel.assignmentId);
      // An owned receipt can outlive its current task. The read-only viewer
      // checks the exact course, task and submission against the learner.
      if (!assignment && !nextPanel.attemptId && nextPanel.revision===undefined) return;
      void openPractice(nextPanel.courseId, nextPanel.assignmentId, nextPanel.title || assignment?.title || "历史提交", origin, nextPanel.attemptId,nextPanel.advice,nextPanel.resultId,nextPanel.revision);
      return;
    }
    dispatchRightPanel({ type: "open-panel", panel: nextPanel });
    if (searchParams.has("panel")) {
      const next = new URLSearchParams(searchParams);
      next.delete("panel");
      setSearchParams(next, { replace: true });
    }
  }

  /** The route panel opens at a chapter's first step when a chapter card asks. */
  function firstNodeForChapter(courseId: string, chapterId?: string) {
    if (!chapterId) return undefined;
    const runtime = runtimes.find((item) => item.course.id === courseId);
    if (!runtime) return undefined;
    const lessonIds = new Set(runtime.lessons.filter((lesson) => lesson.chapterId === chapterId).map((lesson) => lesson.id));
    return runtime.curriculumCoverages.find((coverage) => lessonIds.has(coverage.lessonId))?.nodeId;
  }

  function showRoutePanel(panel: CoursePanel, origin?: DOMRect) {
    if (!panel.courseId) return;
    setPanelOrigin(origin ?? null);
    panelLayoutGraceUntil.current = performance.now() + 500;
    // Commit the address first. The address effect opens this panel after the browser has saved its predecessor.
    setDismissedObjectKey(null);
    const params = rightPanelParams(searchParams, panel);
    if (rightPanel.kind === "my") params.set("from", "my");
    else if (messageOrigin.current) params.set("fromMessage", messageOrigin.current);
    navigate({ search: params.toString(), hash: location.hash }, {state:location.state});
  }

  function goBackPanel() {
    if (previousPanel.kind === "none") return;
    if (previousPanel.kind === "my" && isCoursePanel(rightPanel)) {
      setReturning(rightPanel);
      setDismissedObjectKey(null);
      const params = rightPanelParams(searchParams, previousPanel);
      setCourseOrigin(params, rightPanel, true);
      navigate({ search: params.toString(), hash: location.hash }, { replace: true, state: location.state });
      return;
    }
    dispatchRightPanel({ type: "back" });
    setDismissedObjectKey(null);
  }

  function closeActivePanel() {
    if (rightPanel.kind === "none") return;
    if (rightPanel.kind === "micro") {
      microHost.close();
      return;
    }
    if (rightPanel.kind === "my") {
      setPanel(false);
      requestAnimationFrame(() => panelToggleRef.current?.focus({ preventScroll: true }));
      return;
    }
    dispatchRightPanel({ type: "close" });
    window.requestAnimationFrame(() => {
      const trigger = panelTriggerRef.current;
      const card = messageOrigin.current && document.querySelector<HTMLElement>(`.ef-home-timeline [data-message-id="${CSS.escape(messageOrigin.current)}"]`);
      const focus = trigger?.isConnected ? trigger : card ? card.querySelector<HTMLElement>("button, a") : panelToggleRef.current;
      focus?.focus();
      messageOrigin.current = null;
    });
  }

  function setPanel(open: boolean) {
    if (open) {
      // Preserve the trigger of an object My opens over, so Back can contract
      // to the card that started it. My itself opens from its top toggle.
      setReturning(undefined);
      messageOrigin.current = null;
      if (rightPanel.kind === "none") panelTriggerRef.current = panelToggleRef.current;
    }
    dispatchRightPanel({ type: open ? "open-my" : "close" });
    const base = open ? openPanelParams(searchParams, workspace?.kind) : new URLSearchParams(searchParams);
    if (!open) base.delete("panel");
    setSearchParams(base, { replace: true });
  }

  function showWorkspace(next: PracticeWorkspace) {
    const params = openWorkspaceParams(searchParams);
    params.delete("micro");
    params.delete("practice");
    if (rightPanel.kind === "route" && rightPanel.courseId === next.courseId) {
      const target = rightPanelParams(params, next);
      setCourseOrigin(target, rightPanel, previousPanel.kind === "my");
      navigate({ search: target.toString(), hash: location.hash }, {state:location.state});
    } else if (params.toString() !== searchParams.toString()) setSearchParams(params, { replace: true });
    setPracticeCache(next);
    dispatchRightPanel({ type: "open-practice", panel: next });
  }

  function closeWorkspace() {
    if (!workspace) return;
    const finish = () => {
      const next = removeWorkspaceParam(searchParams, workspace.kind);
      if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
      dispatchRightPanel({ type: "close" });
    };
    if (practiceClosing.current) return;
    const closing = Symbol();
    practiceClosing.current = closing;
    const origin = panelTriggerRef.current?.isConnected ? panelTriggerRef.current.getBoundingClientRect() : panelOrigin;
    void contractPanelToRect(practicePanelRef.current, origin, reducedMotion).then(() => {
      if (practiceClosing.current !== closing) return;
      practiceClosing.current = null;
      finish();
      const trigger = panelTriggerRef.current;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    });
  }

  function announceLearnerActionStart() {
    // A fresh Micro/Assignment begins a new scroll-follow judgement window.
    window.dispatchEvent(new Event("eduflow:learner-action-start"));
  }

  async function openPractice(courseId: string, assignmentId: string, title: string, origin?: DOMRect, attemptId?: string,advice?:PracticeAdvice,resultId?:string,taskRevision?:string) {
    announceLearnerActionStart();
    setPanelOrigin(origin ?? null);
    setDismissedObjectKey(null);
    panelLayoutGraceUntil.current = performance.now() + 500;
    practiceClosing.current = null;
    const shown=taskRevision ?? (coursePreviewEnabled && !attemptId && !advice ? applicationServices.courseRepository.getCourse(courseId)?.revision : undefined);
    showWorkspace({ kind: "practice", courseId, assignmentId, title, ...(shown!==undefined?{revision:shown}:{}), ...(resultId ? { resultId } : {}), ...(attemptId ? { attemptId } : advice?{advice}:{}) });
  }

  async function openMicroInConversation(step: HomeNextStep) {
    if (!step.pathId || !step.knowledgeId) return false;
    const path = applicationServices.microLearningRepository.getPath(step.knowledgeId, {
      mode: "learn",
      pathId: step.pathId,
      ...(step.courseId ? { courseId: step.courseId } : {})
    });
    if (path && !applicationServices.microLearningRepository.getPathProgress(path.id)) {
      try {
        await applicationServices.microLearningRepository.start(path.id, step.courseId);
        if (!browserFirstRelease) void refreshLearnerState(session.userId).catch(() => undefined);
      } catch {
        /* the runner still opens and shows its own retry state */
      }
    }
    microHost.open({
      pathId: step.pathId,
      knowledgeId: step.knowledgeId,
      ...(step.courseId ? { courseId: step.courseId } : {})
    });
    return true;
  }

  function openRouteStep(action: CourseRouteStepAction, courseId: string) {
    const courseRuntime = applicationServices.courseRepository.getCourse(courseId);
    if (action.kind === "micro" && action.pathId) {
      const path = applicationServices.microLearningRepository.getPath(action.nodeId, { courseId, mode: "learn", pathId: action.pathId });
      if (path) {
        dispatchRightPanel({ type: "close" });
        void openMicroInConversation({ courseId, courseTitle: courseRuntime?.course.title ?? "", kind: "micro", title: path.title, nodeId: action.nodeId, knowledgeId: action.nodeId, pathId: path.id, minutes: path.estimatedMinutes });
        return;
      }
    }
    if (action.kind === "practice" && action.assignmentId) {
      openPractice(courseId,action.assignmentId,action.step.title,undefined,undefined,
        courseRuntime?.course.courseType==="personal"?undefined:action.advice);
      return;
    }
    navigate(`/courses/${encodeURIComponent(courseId)}`, { state: courseEntryState("home", location.pathname + location.search + location.hash) });
  }

  function openPracticeNext(step:import("@/features/course/practice/PracticeObject").PracticeNextStep) {
    const course=workspace?.courseId;
    if(!course)return;
    if (step.microPathId && step.nodeId) {
      dispatchRightPanel({type:"close"});
      microHost.open({ pathId: step.microPathId, knowledgeId: step.nodeId, courseId: course });
      return;
    }
    if (step.resourceKind === "assignment" && step.resourceId) {
      dispatchRightPanel({type:"back"});
      void openPractice(course,step.resourceId,step.title,undefined,undefined,step.advice);
      return;
    }
    navigate(`/courses/${encodeURIComponent(course)}`, { state: courseEntryState("home", location.pathname + location.search + location.hash) });
  }

  function toggleHistory(open: boolean) {
    setHistoryPreference(open);
    setHistoryAutoClosed(false);
    manualHistoryDuringPanel.current = open && panelVisible;
    setHistoryOpen(open);
  }

  function newConversation() {
    // "新对话" on an already empty draft must not create another empty one.
    if (!assistant.activeSessionId && assistant.chatMessages.length === 0) {
      dispatchRightPanel({ type: "close" });
      return;
    }
    void assistant.selectSession(null);
    dispatchRightPanel({ type: "close" });
  }

  function selectSession(sessionId: string) {
    void assistant.selectSession(sessionId);
    dispatchRightPanel({ type: "close" });
  }

  function removeContext(id: string) {
    if (id !== "active-object" || !activeObjectIdentity) return;
    setDismissedObjectKey(activeObjectIdentity);
  }

  const conversationTitle = assistant.activeSessionTitle.trim() || assistant.sessions.find((item) => item.id === assistant.activeSessionId)?.title?.trim() || "新对话";
  const composerPlaceholder = planningGoal ? "输入你想学习的目标" : "说说你最近想做的事，或者问我一个问题";

  async function submitFreshMessage(value: string, extras: ComposerExtras) {
    const attachments = freshAttachments.filter((attachment) => !attachment.uploading);
    const ok = await send(value, { ...extras, attachments });
    if (!ok) return;
    setFreshDraft((draft) => draft.trim() === value ? "" : draft);
    setFreshAttachments([]);
    setFreshAttachmentError("");
  }

  const composer = <HomeComposer
    key={session.userId} mentionDirectory={mentionDirectory}
    loadMentions={browserAI ? searchBrowserAssistantMentions : undefined}
    insertText={starter} insertKey={starter}
    contexts={contexts}
    onRemoveContext={removeContext}
    value={freshDraft}
    onChange={setFreshDraft}
    onSubmit={(value, extras) => void submitFreshMessage(value, extras)}
    onStop={() => void assistant.stop()}
    disabled={assistant.loading || (assistant.sending && !assistant.replying)}
    replying={assistant.replying && !assistant.loading}
    attachments={freshAttachments}
    onAddFiles={(files) => void addFreshFiles(files)}
    onRemoveAttachment={(id) => setFreshAttachments((current) => current.filter((attachment) => attachment.id !== id))}
    attachmentError={freshAttachmentError}
    uploadingAttachments={freshAttachments.some((attachment) => attachment.uploading)}
    placeholder={composerPlaceholder}
    hint={<span>Enter 发送 · Shift + Enter 换行 · @ 提及 · / 功能</span>}
  />;

  useEffect(() => {
    if (rightPanel.kind !== "practice" || !practiceCache || practiceClosing.current) return;
    const origin = panelTriggerRef.current?.isConnected ? panelTriggerRef.current.getBoundingClientRect() : panelOrigin;
    void expandPanelFromRect(practicePanelRef.current, origin, reducedMotion);
  }, [panelOrigin, practiceCache, reducedMotion, rightPanel.kind]);

  // Knowledge, material, records and brief panels grow from the same card
  // rectangle through the same morph helper as the route/task panels.
  useEffect(() => {
    if (!["knowledge", "material", "records", "brief"].includes(rightPanel.kind)) return;
    const origin = panelTriggerRef.current?.isConnected ? panelTriggerRef.current.getBoundingClientRect() : panelOrigin;
    void expandPanelFromRect(objectPanelRef.current, origin, reducedMotion);
  }, [activeObjectIdentity, panelOrigin, reducedMotion, rightPanel.kind]);

  const planningControl = <button type="button" className="ef-ui-chip" aria-pressed={planningGoal}
    disabled={assistant.sending} onClick={() => setPlanningGoal(value => !value)}>
    {planningGoal ? (assistant.sending ? "正在规划学习目标…" : "学习规划 · 点击取消") : "找课或创建专属课程"}
  </button>;
  const emptyExamples = config.examples.map((example) => ({ id: example.id, label: example.label, onSelect: () => void send(example.prompt) }));

  return <ActiveAssistantObjectContext.Provider value={activeObject}><MicroHostProvider host={microHost}><main onPointerDownCapture={(event) => { if ((event.target as Element | null)?.closest?.(".ef-assistant-micro-frame, .ef-home-route-panel, .ef-home-workspace, .ef-home-knowledge-panel-host, .ef-home-object-panel-host")) setDismissedObjectKey(null); }} className={`ef-home ${panelOpen ? "has-panel" : ""} ${workspace || sideMicroVisible ? "has-workspace" : ""} ${routePanelOpen ? "has-route" : ""} ${knowledgePanelOpen ? "has-knowledge" : ""} ${materialPanel ? "has-material" : ""} ${recordsPanelOpen ? "has-records" : ""} ${briefPanel ? "has-brief" : ""} ${routePageOpen ? "is-route-page" : ""}`} data-view={view} data-history={historyOpen ? "open" : "closed"} data-micro-form={microForm} data-workspace={sideMicroVisible ? "micro" : workspace?.kind ?? ""} data-route-page={routePageOpen ? "1" : undefined}>
    {rightPanel.kind === "none" && microForm === "closed" && <button ref={panelToggleRef} type="button" className={`ef-home-panel-toggle ${panelOpen ? "is-open" : ""}`} aria-expanded={panelOpen} aria-controls="ef-my-panel" onClick={() => setPanel(!panelOpen)}><PanelRight size={16} aria-hidden="true" />我的</button>}

    {view === "fresh" ? <section className="ef-home-fresh" aria-label="开始对话">
      <div className="ef-home-fresh-inner">
        <h1>想聊点什么？</h1>
        <p className="ef-home-fresh-sub">可以问问题、说说想学什么，或者只是随便看看。</p>
        {planningControl}
        {composer}
        <HomeAssistantError message={assistant.error} />
        {emptyExamples.length ? <div className="ef-home-example-row" aria-label="示例">
          {emptyExamples.map((example) => <button key={example.id} type="button" className="ef-ui-chip" onClick={example.onSelect}>{example.label}</button>)}
        </div> : null}
      </div>
    </section> : <div className="ef-home-body">
      <ConversationHistory
        open={historyOpen}
        narrow={narrow}
        sessions={assistant.sessions}
        activeSessionId={assistant.activeSessionId}
        query={assistant.sessionsQuery}
        hasMore={assistant.sessionsHasMore}
        loadingMore={assistant.sessionsLoadingMore}
        loading={assistant.loading}
        onSearch={assistant.searchSessions}
        onLoadMore={assistant.loadMoreSessions}
        onNew={newConversation}
        onSelect={selectSession}
        onRename={assistant.renameSession}
        onDelete={assistant.deleteSession}
        onCollapse={() => toggleHistory(false)}
      />
      <div className="ef-home-work">
        <div className="ef-home-column" ref={historyStageRef}>
          <HomeConversation
            messages={assistant.chatMessages}
            session={session}
            cardActions={cardActions}
            loading={assistant.loading}
            sending={assistant.sending}
            replying={assistant.replying}
            onStop={() => void assistant.stop()}
            error={assistant.error}
            contexts={contexts}
            onRemoveContext={removeContext}
            starter={starter}
            planningControl={planningControl}
            onSend={send}
            suggestions={[]}
            emptyExamples={emptyExamples}
            emptyTitle="想聊点什么？"
            emptyDescription="可以问问题、说说想学什么，或者只是随便看看。"
            previewPerson={null}
            onRetry={() => void assistant.retry()}
            title={conversationTitle}
            conversationKey={assistant.activeSessionId}
            onExpandHistory={historyOpen ? undefined : () => toggleHistory(true)}
            layoutEpoch={`${historyOpen}|${panelVisible}|${rightPanel.kind}|${sideMicroVisible}`}
          />
        </div>
      </div>
    </div>}

    {panelOpen ? <MyPanel
      integrated
      session={session}
      open
      loading={assistant.loading}
      onClose={closeActivePanel}
      onBack={previousPanel.kind === "none" ? undefined : goBackPanel}
      backLabel={panelBackLabel(previousPanel)}
      returning={courseOrigin(searchParams, rightPanel)?.course ?? returning}
      onOpenCourse={showRoutePanel}
    /> : null}

    <ObjectPanelSwitch
      panelMaterial={panelMaterial}
      panel={rightPanel}
      session={session}
      messages={assistant.messages}
      onClose={closeActivePanel}
      onOpenCourse={(courseId) => navigate(`/courses/${encodeURIComponent(courseId)}`, { state: courseEntryState("home", location.pathname + location.search + location.hash) })}
      onSelectNode={(nodeId) => dispatchRightPanel({ type: "open-knowledge", nodeId })}
      route={routePanelOpen ? {
        ...courseRouteEntry(location, previousPanel),
        ...(rightPanel.kind === "route" && routeProjection && routeRuntime ? {
          panel: rightPanel,
          runtime: routeRuntime,
          projection: routeProjection,
          decision: routeDecision,
          continueAction: routeNext ?? undefined,
          onGoalSaved: (updated: NavigationDecision) => {
            setRouteDecision(updated);
            if (updated.courseId === focusCourseId) setNavigationDecision(updated);
          },
          onStart: openRouteStep
        } : {
          panel: rightPanel,
          issued: classroom.data,
          error: rightPanel.kind === "class-route" ? classroom.error : "此课程版本已不可访问。"
        }),
        onModeChange: setRouteMode,
        originRect: panelOrigin,
        originElement: previousPanel.kind === "my" ? null : panelTriggerRef.current,
        onBack: previousPanel.kind !== "none" ? goBackPanel : closeActivePanel,
        backLabel: previousPanel.kind !== "none" ? panelBackLabel(previousPanel) : messageOrigin.current ? "返回对话" : "返回首页",
        onInteract: () => setDismissedObjectKey(null)
      } : null}
      practice={practiceCache ? {
        panel: practiceCache,
        onAddress:address=>dispatchRightPanel({type:"practice-position",key:panelKey(practiceCache),address}),
        assistantSessionId: assistant.activeSessionId ?? undefined,
        onOpenNextStep: openPracticeNext,
        onClose: closeWorkspace,
        ...(previousPanel.kind !== "none" ? { onBack: goBackPanel, backLabel: panelBackLabel(previousPanel) } : {}),
        surface: {
          ref: practicePanelRef,
          className: `ef-home-workspace${rightPanel.kind === "practice" ? "" : " is-hidden"}`,
          onPointerDown: () => setDismissedObjectKey(null)
        }
      } : null}
      surfaces={{
        knowledge: { className: "ef-home-knowledge-panel-host", ref: objectPanelRef },
        material: { className: "ef-home-object-panel-host", ref: objectPanelRef },
        records: { className: "ef-home-object-panel-host", ref: objectPanelRef },
        brief: { className: "ef-home-object-panel-host", ref: objectPanelRef }
      }}
    />

    <MicroHostLayer host={microHost} session={session} sideVisible={sideMicroVisible} />
  </main></MicroHostProvider></ActiveAssistantObjectContext.Provider>;
}

function readHistoryPreference(key: string) {
  try { return window.localStorage.getItem(key) !== "0"; } catch { return true; }
}

/** Small media-query subscription used only for the narrow overlay drawer. */
function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => typeof window === "undefined" ? false : window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/** The full panel opens only after selecting a course. */
function projectHomeCourse(
  runtime: NonNullable<ReturnType<typeof applicationServices.courseRepository.getCourse>>,
  courseState: ReturnType<typeof applicationServices.learningProgressRepository.getCourseState>,
  records: ReturnType<typeof applicationServices.userKnowledgeRepository.getUserKnowledge>,
  titles: ReadonlyMap<string, string>,
  graph: ReturnType<typeof applicationServices.knowledgeRepository.getVisibleGraph>,
  decision: NavigationDecision | null
) {
  return buildHomeCourseProjection({
    runtime,
    graph,
    records,
    courseState,
    ...(decision ? { decision } : {}),
    microFor: (nodeId): HomeMicroAsset | undefined => {
      return courseMicroAsset(applicationServices.microLearningRepository,runtime.course.id,nodeId);
    },
    titleFor: (nodeId) => titles.get(nodeId)
  });
}
