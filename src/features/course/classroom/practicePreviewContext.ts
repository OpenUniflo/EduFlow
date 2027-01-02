import { createContext, useContext } from "react";
import { filterTeachingOrder, teachingTaskOrder, visiblePracticeLinks, type ClassCourseMap } from "./courseMap";
import type { PracticeTask } from "./model";

/** Only supplied by an isolated sample application. A query parameter or a
 * missing delivery must never turn a real assignment into private practice. */
export type PracticeScope = { owner: string; courseId: string } & (
  | { kind: "platform"; revision: string }
  | { kind: "class"; revision: number; classId: string; accessId: string }
);
export function privateDraftKey(owner:string, courseId:string, revision:string|number, taskId:string, accessId?:string) {
  return JSON.stringify(["private-practice",owner,courseId,revision,taskId,accessId]);
}

export function hasPrivateDraft(owner:string,courseId:string,revision:string|number,id:string,access?:string) {
  try { return !!sessionStorage.getItem(privateDraftKey(owner,courseId,revision,id,access)); }
  catch { return false; }
}

export type PrivateAnswer = { note: string; link: string };
export type PrivatePractice = {
  task: PracticeTask;
  read(): PrivateAnswer | undefined;
  save(answer: PrivateAnswer): void;
};
export type PracticePreviewSource = {
  entry: string;
  trial?(access:string,path:string):import("@/features/learning/micro/microLearning").MicroLearningPath|undefined;
  /** Optional sample-only task flags. The map values are display names, never learner content. */
  milestones?: {
    read(courseId: string, revision: "draft" | number | string, classId?: string): ReadonlyMap<string, string>;
    progress(courseId: string, revision: "draft" | number | string, classId?: string): readonly import("./courseSurface").MilestoneLink[];
    saveProgress(courseId: string, links: readonly import("./courseSurface").MilestoneLink[]): void;
    mark(courseId: string, taskId: string, enabled: boolean): void;
  };
  requiresSubmission(courseId: string, taskId: string): boolean;
  setRequiresSubmission(courseId: string, taskId: string, required: boolean): void;
  publish(courseId: string, classId: string, choices: Readonly<Record<string, boolean>>, requestId: string): void;
  independent(scope: PracticeScope, taskId: string): PrivatePractice | undefined;
};

export const PracticePreviewContext = createContext<PracticePreviewSource | undefined>(undefined);
export function usePracticePreview() {
  return useContext(PracticePreviewContext);
}

export function independentPlatformPractice(source: PracticePreviewSource | undefined, owner: string | undefined,
  courseId: string, revision: string | undefined, taskId: string, status?: string) {
  if (!source || !owner || !revision || status && status !== "not_started") return;
  const activity = source.independent({kind: "platform", owner, courseId, revision}, taskId);
  if (activity?.task.id === taskId && activity.task.courseId === courseId) return activity;
}

export function hasPlatformDraft(source:PracticePreviewSource|undefined,owner:string|undefined,courseId:string,
    revision:string|undefined,task:{assignmentId:string;status?:string;eligibility:{canStart:boolean}}) {
  return !!owner && !!revision && task.eligibility.canStart &&
    hasPrivateDraft(owner,courseId,revision,task.assignmentId) &&
    !!independentPlatformPractice(source,owner,courseId,revision,task.assignmentId,task.status);
}

export const privatePracticeLabel = "自主练习 · 无需提交";

/** Restore only the preview's explicit private placements after simulation has
 * resolved the issued work. They never enter its receipts or evaluation. */
export function withPrivatePlacements(map: ClassCourseMap, snapshot: ClassCourseMap,
  independent: ReadonlySet<string>) {
  if (!independent.size) return map;
  const visible = new Set([...independent, ...map.chapters.flatMap(ch => ch.nodes.flatMap(n => n.tasks.map(t => t.id)))]);
  const teaching = snapshot.teaching && filterTeachingOrder(snapshot.teaching, visible);
  const order = teachingTaskOrder(teaching?.assignments);
  // issuedCourseMap projects the same chapters and node positions, including
  // repeated occurrences of a knowledge point. Never join by point ID alone.
  return { ...map, teaching, chapters: map.chapters.map((chapter, i) => ({
    ...chapter, nodes: chapter.nodes.map((node, j) => {
      const original = snapshot.chapters[i].nodes[j];
      const extra = original.tasks.filter(t => independent.has(t.id)).map(t => ({ ...t, required: false }));
      return { ...visiblePracticeLinks(original, visible), tasks: order([...node.tasks, ...extra]) };
    }),
  })) };
}

/** The drawer and full course use the same authorized practice per task. */
export function pointPractices(owner:string, map:ClassCourseMap, grant:import("./courseRelease").CourseAccess|undefined,
  practice:import("./studentPractice").StudentPractice, preview?:PracticePreviewSource) {
  const {byId}=practice;
  const taskStates=grant ? new Map([...practice.byId].map(([id,step]) => [id, step.stateLabel ?? "待完成"])) : undefined;
  const independent = new Map<string, PrivatePractice>();
  if (grant && preview) {
    const { courseId, classId, revision, id: accessId } = grant;
    for (const chapter of map.chapters) for (const node of chapter.nodes) for (const { id } of node.tasks) {
      // An issued task always keeps its real round, history and operation.
      if (byId.has(id) || independent.has(id)) continue;
      const practice = preview.independent({ kind: "class", owner, classId, courseId, revision, accessId }, id);
      if (practice && practice.task.id === id && practice.task.courseId === courseId) {
        independent.set(id, practice);
        taskStates?.set(id, privatePracticeLabel);
      }
    }
  }
  return {taskStates,independent};
}
