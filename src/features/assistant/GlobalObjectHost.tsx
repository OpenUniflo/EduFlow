import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useReducedMotion } from "motion/react";
import { applicationServices } from "@/app/services/applicationServices";
import { MicroHostLayer, MicroHostProvider, useMicroHostController } from "@/features/home/MicroHost";
import { panelKey,type RightPanel } from "@/features/home/rightPanel";
import { usePanelMaterial } from "@/features/home/usePanelMaterial";
import { ObjectPanelSwitch } from "@/features/home/ObjectPanelSwitch";
import { activePracticePanel, panelForTarget } from "@/features/home/panelForTarget";
import type { CourseRouteStepAction } from "@/features/course/path/CourseRoutePanel";
import { courseEntrySourceForPath, courseEntryState } from "@/features/course/pages/courseEntry";
import { useCourseProjection } from "@/features/course/path/useCourseProjection";
import type { MockSession } from "@/features/auth/types";
import { shouldHandleShellEscape } from "@/shared/ui/escapeLayer";
import { expandPanelFromRect, usePanelContraction } from "@/shared/ui/panelMorph";
import { ActiveAssistantObjectContext, type ActiveAssistantObject } from "./activeObject";
import { useAssistantRuntime } from "./AssistantRuntimeContext";
import type { AssistantObjectTarget } from "./objectTarget";
import "@/features/home/home.css";
import "./globalObjectHost.css";

const EMPTY_PANEL: RightPanel = { kind: "none" };

/**
 * One Object Shell host for every page outside Home. The floating Assistant
 * dispatches a presentation-neutral target; this host opens the same panels the
 * Home conversation uses, on the page the learner is already reading.
 */
export function GlobalObjectHost({ session, children }: { session: MockSession; children: React.ReactNode }) {
  const assistant = useAssistantRuntime();
  const location = useLocation();
  const navigate = useNavigate();
  const reducedMotion = Boolean(useReducedMotion());
  const microHost = useMicroHostController({ session, conversationKey: assistant.activeSessionId });
  const [panel, setPanel] = useState<RightPanel>(EMPTY_PANEL);
  const [origin, setOrigin] = useState<DOMRect | null>(null);
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const contract = usePanelContraction(panelKey(panel) + location.key, reducedMotion);
  const panelPath = useRef<string | null>(null);
  const savedPanel = useRef<{ path: string; panel: RightPanel } | null>(null);
  const objectPanelRef = useRef<HTMLDivElement>(null);
  const route = useCourseProjection(session, panel.kind === "route" ? panel.courseId : null);

  function openObject(target: AssistantObjectTarget, nextOrigin?: DOMRect, nextTrigger?: HTMLElement | null) {
    setOrigin(nextOrigin ?? null);
    setTrigger(nextTrigger ?? null);
    panelPath.current = location.pathname;
    savedPanel.current = null;
    microHost.dismissSide();
    setPanel(panelForTarget(target));
  }

  function closePanel() {
    savedPanel.current = null;
    setPanel(EMPTY_PANEL);
  }

  function dismissPanel() {
    const finish = () => {
      closePanel();
      window.requestAnimationFrame(() => {
        const focus = trigger?.isConnected && !trigger.closest("[inert]") ? trigger
          : document.querySelector<HTMLElement>(".course-design-assistant-trigger");
        focus?.focus({ preventScroll: true });
      });
    };
    // The route already contracts itself before invoking this callback.
    if (panel.kind === "route") return finish();
    contract(objectPanelRef.current, origin, finish);
  }

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{target: AssistantObjectTarget; origin?: DOMRect; trigger?: HTMLElement}>).detail;
      if (detail?.target) openObject(detail.target, detail.origin, detail.trigger);
    };
    window.addEventListener("eduflow:open-object", handler);
    return () => window.removeEventListener("eduflow:open-object", handler);
  }, [location.pathname]);

  // A dedicated page opened by 放大 closes the panel, and returning restores the
  // same object instead of leaving a stale overlay on the next page.
  useEffect(() => {
    if (panel.kind === "none") {
      const saved = savedPanel.current;
      if (saved && saved.path === location.pathname) {
        savedPanel.current = null;
        setPanel(saved.panel);
      }
      return;
    }
    if (panelPath.current && panelPath.current !== location.pathname) {
      savedPanel.current = { path: panelPath.current, panel: panel };
      setPanel(EMPTY_PANEL);
    }
  }, [location.pathname, panel]);

  useEffect(() => {
    if (panel.kind === "none" || panel.kind === "route") return;
    function onKeyDown(event: KeyboardEvent) {
      if (!shouldHandleShellEscape(event)) return;
      dismissPanel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dismissPanel, panel.kind]);

  useEffect(() => {
    if (panel.kind === "none" || panel.kind === "route") return;
    void expandPanelFromRect(objectPanelRef.current, origin ?? trigger?.getBoundingClientRect(), reducedMotion);
  }, [origin, panel.kind, reducedMotion, trigger]);

  const panelMaterial = usePanelMaterial(panel, session.userId);
  const activeObject = useMemo<ActiveAssistantObject | null>(() => {
    const presence = microHost.presence;
    if (presence && presence.form !== "closed") {
      const path = applicationServices.microLearningRepository.getPath(presence.knowledgeId, {
        mode: "learn",
        pathId: presence.pathId,
        ...(presence.courseId ? { courseId: presence.courseId } : {})
      });
      return { kind: "micro", pathId: presence.pathId, knowledgeId: presence.knowledgeId, ...(presence.courseId ? { courseId: presence.courseId } : {}), title: path?.title ?? "小练习" };
    }
    if (panel.kind === "knowledge") return { kind: "knowledge", nodeId: panel.nodeId, title: applicationServices.knowledgeRepository.getNode(panel.nodeId, { visibleScopes: ["global", "tenant", "user"], userId: session.userId })?.title ?? "学习点" };
    if (panel.kind === "practice") return activePracticePanel(panel,new URLSearchParams(location.search).get("actionRunId") || undefined);
    if (panel.kind === "route") return { kind: "route", courseId: panel.courseId, title: route.runtime?.course.title ?? "课程路线" };
    if (panel.kind === "material") return panelMaterial?.material ? { ...panel, title: panelMaterial.material.title } : null;
    if (panel.kind === "records") return { kind: "records", title: "学习记录" };
    if (panel.kind === "brief") {
      const message = assistant.messages.find((item) => item.id === panel.messageId);
      const brief = message?.structuredContent?.type === "course_creation_brief" ? message.structuredContent : null;
      return { kind: "brief", messageId: panel.messageId, title: brief?.goal ?? "课程简介" };
    }
    return null;
  }, [assistant.messages, microHost.presence, panel, panelMaterial, route.runtime, session.userId,location.search]);

  function openRouteStep(action: CourseRouteStepAction, courseId: string) {
    closePanel();
    if (action.kind === "micro" && action.pathId) {
      microHost.open({ pathId: action.pathId, knowledgeId: action.nodeId, courseId });
      return;
    }
    if (action.kind === "practice" && action.assignmentId) {
      openObject({ kind: "practice", courseId, assignmentId: action.assignmentId,advice:action.advice });
      return;
    }
    navigateToCourse(courseId);
  }

  function navigateToCourse(courseId: string) {
    const returnTo = `${location.pathname}${location.search}`;
    const source = courseEntrySourceForPath(returnTo) ?? "home";
    navigate(`/courses/${encodeURIComponent(courseId)}`, { state: courseEntryState(source, returnTo) });
  }

  function openPracticeNext(step:import("@/features/course/practice/PracticeObject").PracticeNextStep) {
    const courseId = panel.kind === "practice" ? panel.courseId : null;
    if (!courseId) return;
    closePanel();
    if (step.microPathId && step.nodeId) {
      microHost.open({ pathId: step.microPathId, knowledgeId: step.nodeId, courseId });
      return;
    }
    if (step.resourceKind === "assignment" && step.resourceId) {
      openObject({ kind: "practice", courseId, assignmentId: step.resourceId,advice:step.advice });
      return;
    }
    navigateToCourse(courseId);
  }

  return <MicroHostProvider host={microHost}>
    <ActiveAssistantObjectContext.Provider value={activeObject}>{children}</ActiveAssistantObjectContext.Provider>
    {location.pathname !== "/" ? <MicroHostLayer host={microHost} session={session} /> : null}
    {location.pathname !== "/" ? <ObjectPanelSwitch
      panelMaterial={panelMaterial}
      panel={panel}
      session={session}
      messages={assistant.messages}
      onClose={dismissPanel}
      onOpenCourse={(courseId) => { closePanel(); navigateToCourse(courseId); }}
      onSelectNode={(nodeId) => setPanel({ kind: "knowledge", nodeId })}
      route={panel.kind === "route" && route.projection && route.runtime ? {
        panel,
        runtime: route.runtime,
        projection: route.projection,
        decision: route.decision,
        originRect: origin,
        originElement: trigger?.closest("[inert]") ? null : trigger,
        onStart: (action) => openRouteStep(action, panel.courseId)
      } : null}
      practice={panel.kind === "practice" ? {
        panel,
        onAddress:advice=>setPanel(current=>current.kind==="practice" && panelKey(current)===panelKey(panel)
          ? {...current,advice}:current),
        assistantSessionId: assistant.activeSessionId ?? undefined,
        onOpenNextStep: openPracticeNext,
        onClose: dismissPanel,
        surface: { className: "ef-global-object-panel ef-global-practice", ref: objectPanelRef, dataFloatingPanel: true }
      } : null}
      surfaces={{
        route: { className: "ef-global-object-panel", ref: objectPanelRef, dataFloatingPanel: true },
        knowledge: { className: "ef-global-object-panel", ref: objectPanelRef, dataFloatingPanel: true },
        material: { className: "ef-global-object-panel", ref: objectPanelRef, dataFloatingPanel: true },
        records: { className: "ef-global-object-panel", ref: objectPanelRef, dataFloatingPanel: true },
        brief: { className: "ef-global-object-panel", ref: objectPanelRef, dataFloatingPanel: true }
      }}
    /> : null}
  </MicroHostProvider>;
}
