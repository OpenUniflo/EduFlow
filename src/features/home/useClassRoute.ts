import { useMemo } from "react";
import type { MockSession } from "@/features/auth/types";
import { useClassData } from "@/features/course/classroom/client";

import type { ClassCourseMap } from "@/features/course/classroom/courseMap";
import { classPointLabel, type ClassPointSummary, type CourseAccess } from "@/features/course/classroom/courseRelease";
import { coursePlacements } from "@/features/course/classroom/coursePlacements";
import { courseStops } from "@/features/course/classroom/courseStops";
import type { StudentDelivery } from "@/features/course/classroom/model";
import { studentPractice } from "@/features/course/classroom/studentPractice";
import { directoryPointPath } from "@/shared/learning/courseLocations";
import type { RightPanel } from "./rightPanel";
import { coursePageHref } from "./panelParams";

type IssuedPanel = Extract<RightPanel, { kind: "class-route" }>;
type Roster = { deliveries: StudentDelivery[]; access?: CourseAccess[] };
type Edition = Partial<ClassPointSummary> & { map: ClassCourseMap; revision: number };

/** Resolve the same issued map and roster as StudentCourse. A delivery
 * authorizes its task, never the learning points of an ungranted edition. */
export function issuedRoute(target: IssuedPanel, roster: Roster, edition: Edition) {
  const { courseId, classId, deliveryId, revision } = target;
  const entry = roster.deliveries.find(row => row.id === deliveryId) ?? roster.access?.find(row => row.id === deliveryId);
  if (!entry || entry.courseId !== courseId || entry.classId !== classId ||
      entry.revision !== revision || edition.revision !== revision) return;
  const grants = roster.access?.filter(row => row.courseId === courseId && row.classId === classId) ?? [];
  const grant = grants.find(row => row.revision === revision);
  const latest = Math.max(0, ...grants.map(row => row.revision));
  const href = coursePageHref({ deliveryId: entry.id });
  const base = { href, title: entry.courseTitle, subtitle: "班级课程 · " + entry.className + " · v" + revision };

  const practice = studentPractice(edition.map, entry, roster.deliveries, revision, latest);
  if (!grant) {
    return { ...base, tasksOnly: true as const, status: undefined,
      steps: practice.steps.map(step => ({ ...step, href: href + "?" + new URLSearchParams({task: step.deliveryId}) })) };
  }
  const { nextPractice, courseStatus } = edition;
  const optional = new Set(edition.optional);
  const route = courseStops(edition.map, new Set(edition.learned), "learner", undefined,
    new Set(edition.learning), true, optional, edition.waits ?? {});
  const recommendation = nextPractice && revision === latest && nextPractice.accessId === grant.id &&
    nextPractice.revision === revision && nextPractice.classId === classId && nextPractice.courseId === courseId &&
    practice.byId.get(nextPractice.taskId)?.deliveryId === nextPractice.deliveryId ? nextPractice : undefined;
  const locations = new Map(coursePlacements(edition.map).map(place => [place.viewId, place]));
  const steps = route.placements.map(step => ({
    ...step, place: locations.get(step.id)!, href: directoryPointPath(href, step.nodeId, step),
    requirement: optional.has(step.nodeId) ? "optional" as const : "required" as const,
    stateLabel: classPointLabel(edition, step.nodeId)
  }));
  return { ...base, tasksOnly: false as const, status: courseStatus, steps, grant, edition, practice, recommendation };
}

export type ClassRoute = NonNullable<ReturnType<typeof issuedRoute>> & { checking: boolean };

export function useClassRoute(session: MockSession, panel: RightPanel) {
  const target = panel.kind === "class-route" ? panel : undefined;
  const enabled = !!target;
  const mine = useClassData<Roster>("mine", {}, 0, enabled, session.userId, true);
  const map = useClassData<Edition>("course-map", { id: target?.deliveryId ?? "" }, 0, enabled, session.userId);
  const data = useMemo(() => target && mine.data && map.data
    ? issuedRoute(target, mine.data, map.data) : undefined, [target, mine.data, map.data]);
  const error = mine.error || map.error || (target && (!enabled || (mine.data && !mine.checking && map.data && !map.checking && !data))
    ? "此班级或此课程版本已不可访问。" : undefined);
  return { data: data && { ...data, checking: !!(mine.checking || map.checking) }, error, retry: () => { mine.reload(); map.reload(); } };
}
