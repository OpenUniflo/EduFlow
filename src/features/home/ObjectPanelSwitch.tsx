import type { ReactNode, RefObject } from "react";
import { archiveHref } from "@/features/archive/model/atlasParams";
import type { AssistantMessage } from "@/features/assistant/assistantContract";
import type { MockSession } from "@/features/auth/types";
import { PracticeObject,type PracticeNextStep } from "@/features/course/practice/PracticeObject";
import type { CourseRouteMode, CourseRouteStepAction } from "@/features/course/path/CourseRoutePanel";
import type { CourseEntrySource } from "@/features/course/pages/courseEntry";
import type { HomeCourseProjection } from "@/features/course/path/courseLearnerProjection";
import type { CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import type { NavigationDecision } from "@/shared/learning/navigation";
import { CourseBriefPanel } from "./CourseBriefPanel";
import { HomeRoutePanel, type RouteContinuation } from "./HomeRoutePanel";
import { KnowledgePanel } from "./KnowledgePanel";
import { MaterialPanel } from "./MaterialPanel";
import { RecordsPanel } from "./RecordsPanel";
import { isCoursePanel, panelKey, type CoursePanel, type RightPanel } from "./rightPanel";
import type { ClassRoute } from "./useClassRoute";

/** A host-owned wrapper around one panel kind. Home and GlobalObjectHost only
 * differ in these surfaces and in their state/history lifecycle. */
export type ObjectPanelSurface = {
  className?: string;
  ref?: RefObject<HTMLDivElement | null>;
  onPointerDown?(): void;
  dataFloatingPanel?: boolean;
};

export type ObjectPanelRoute = {
  onModeChange?(mode: CourseRouteMode): void;
  originRect?: DOMRect | null;
  originElement?: HTMLElement | null;
  onBack?(): void;
  backLabel?: string;
  entrySource?: CourseEntrySource;
  entryReturnTo?: string;
  onInteract?(): void;
} & ({
  panel: Extract<RightPanel, { kind: "route" }>;
  runtime: CourseRuntimeData;
  projection: HomeCourseProjection;
  decision: NavigationDecision | null;
  continueAction?: RouteContinuation;
  onGoalSaved?(decision: NavigationDecision): void;
  onStart(action: CourseRouteStepAction, courseId: string): void;
} | { panel: CoursePanel; issued?: ClassRoute; error?: string; onRetry?: () => void });

export type ObjectPanelPractice = {
  onBack?(): void;
  backLabel?: string;
  panel: Extract<RightPanel, { kind: "practice" }>;
  onAddress?(address:import("@/features/course/path/platformNextPractice").PracticeAdvice):void;
  assistantSessionId?: string;
  onOpenNextStep(step:PracticeNextStep): void;
  onClose(): void;
  surface: ObjectPanelSurface;
};

export type ObjectPanelSwitchProps = {
  panelMaterial?: import("./usePanelMaterial").PanelMaterialResult;
  panel: RightPanel;
  session: MockSession;
  messages: readonly AssistantMessage[];
  onClose(): void;
  onOpenCourse(courseId: string): void;
  onSelectNode(nodeId: string): void;
  route?: ObjectPanelRoute | null;
  practice?: ObjectPanelPractice | null;
  surfaces?: Partial<Record<RightPanel["kind"], ObjectPanelSurface>>;
};

function Surface({ surface, children }: { surface?: ObjectPanelSurface; children: ReactNode }) {
  if (!surface) return <>{children}</>;
  return <div ref={surface.ref} className={surface.className} onPointerDown={surface.onPointerDown} data-floating-panel={surface.dataFloatingPanel ? "true" : undefined}>{children}</div>;
}

/**
 * The only panel render switch. Hosts pass their surface wrappers and
 * host-specific callbacks; no host re-lists the panel components.
 */
export function ObjectPanelSwitch({
  panelMaterial,
  panel,
  session,
  messages,
  onClose,
  onOpenCourse,
  onSelectNode,
  route,
  practice,
  surfaces
}: ObjectPanelSwitchProps) {
  const practiceNode = practice ? <Surface surface={practice.surface}>
    <PracticeObject
      key={`${practice.panel.courseId}:${practice.panel.assignmentId}`}
      session={session}
      courseId={practice.panel.courseId}
      assignmentId={practice.panel.assignmentId}
      revision={practice.panel.revision}
      advice={practice.panel.advice} onAddress={practice.onAddress}
      {...(practice.panel.attemptId ? { attemptId: practice.panel.attemptId, resultId: practice.panel.resultId } : {})}
      size="panel"
      assistantSessionId={practice.assistantSessionId}
      onOpenNextStep={practice.onOpenNextStep}
      onClose={practice.onClose}
      onReturn={practice.onBack ?? practice.onClose}
      returnLabel={practice.backLabel}
    />
  </Surface> : null;

  if (panel.kind === "practice") return practiceNode;

  let active: ReactNode = null;
  if (isCoursePanel(panel) && route) {
    active = <Surface surface={surfaces?.route}>
      <HomeRoutePanel
        key={session.userId + panelKey(route.panel)}
        owner={session.userId}
        courseId={route.panel.courseId}
        {...("runtime" in route ? {
          courseTitle: route.runtime.course.title,
          chapterId: route.panel.chapterId,
          edition: route.panel.edition,
          focusNodeId: route.panel.nodeId,
          projection: route.projection,
          decision: route.decision,
          continueAction: route.continueAction,
          onGoalSaved: route.onGoalSaved,
          onStart: (action: CourseRouteStepAction) => route.onStart(action, route.panel.courseId)
        } : { issued: route.issued, error: route.error, onRetry: route.onRetry, courseTitle: route.issued?.title ?? "课程路线" })}
        originRect={route.originRect}
        originElement={route.originElement}
        {...(route.onBack ? { onBack: route.onBack } : {})}
        {...(route.backLabel ? { backLabel: route.backLabel } : {})}
        {...(route.entrySource ? { entrySource: route.entrySource } : {})}
        {...(route.entryReturnTo ? { entryReturnTo: route.entryReturnTo } : {})}
        {...(route.onModeChange ? { onModeChange: route.onModeChange } : {})}
        onClose={onClose}
        {...(route.onInteract ? { onInteract: route.onInteract } : {})}
      />
    </Surface>;
  } else if (panel.kind === "knowledge") {
    active = <Surface surface={surfaces?.knowledge}>
      <KnowledgePanel
        session={session}
        nodeId={panel.nodeId}
        archiveHref={archiveHref({ focus: `knowledge:${panel.nodeId}` })}
        onClose={onClose}
        onOpenCourse={onOpenCourse}
        onSelectNode={onSelectNode}
      />
    </Surface>;
  } else if (panel.kind === "material") {
    active = <Surface surface={surfaces?.material}>
      <MaterialPanel
        courseId={panel.courseId}
        materialId={panel.materialId}
        value={panelMaterial}
        onClose={onClose}
      />
    </Surface>;
  } else if (panel.kind === "records") {
    active = <Surface surface={surfaces?.records}><RecordsPanel onClose={onClose} /></Surface>;
  } else if (panel.kind === "brief") {
    active = <Surface surface={surfaces?.brief}>
      <CourseBriefPanel key={`${session.userId}:${panel.messageId}`} accountId={session.userId} messageId={panel.messageId} messages={messages} onClose={onClose} />
    </Surface>;
  }

  return <>{practiceNode}{active}</>;
}
