import { z } from "zod";
import type { ClassCourseMap } from "../classroom/courseMap";
import type { CourseRuntimeData } from "../runtime/courseRuntime";
import type { CourseAuthoringAccess } from "./CourseAuthoringDraftRepository";
import type { CourseAuthoringDraftState } from "./courseAuthoringDraft";

// Keep only unsaved text in this tab. Course data, permissions, published
// previews and the revision used for a save always come from the server.
const prefix = "eduflow.course.inputs.1:";
const lifetime = 60 * 60 * 1000;
const keyFor = (actor: string, courseId: string) => prefix + JSON.stringify([actor, courseId]);
const entry = z.strictObject({
  actor: z.string(), courseId: z.string(), courseRevision: z.string(),
  draftRevision: z.number().int().nonnegative(), expires: z.number(),
  title: z.string().max(180).optional(), targetOutcome: z.string().optional(),
  buffers: z.record(z.string(), z.string()),
});

type Inputs = { info?: CourseAuthoringDraftState["courseInfo"]; buffers: Record<string, string> };
type Scope = Pick<CourseAuthoringAccess, "actor" | "courseId" | "courseRevision">;
type Course = Pick<CourseRuntimeData["course"], "title" | "targetOutcome">;

export function courseInputScope(owner: string, base: CourseRuntimeData, revision: number, access?: CourseAuthoringAccess): Scope | undefined {
  if (!access?.canEdit || access.maintenance || access.actor !== owner || access.courseId !== base.course.id ||
      !access.courseRevision || access.courseRevision !== base.revision ||
      (access.draftRevision !== undefined && access.draftRevision !== revision)) return;
  return { actor: owner, courseId: base.course.id, courseRevision: base.revision };
}

function read(key: string) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    const { data } = entry.safeParse(JSON.parse(raw));
    if (data && data.expires > Date.now() && keyFor(data.actor, data.courseId) === key) return data;
  } catch { /* Ignore malformed or inaccessible tab storage. */ }
}

// Called at session startup and on sign-out/account transfer.
export function clearCourseEditorInputs(owner?: string) {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(prefix) && (!owner || read(key)?.actor !== owner)) sessionStorage.removeItem(key);
    }
  } catch { /* Storage can be disabled. */ }
}

export function restoreCourseEditorInputs(scope: Scope | undefined, revision: number, course: Course, map: ClassCourseMap): Inputs & { conflict?: boolean } {
  if (!scope) return { buffers: {} };
  const saved = read(keyFor(scope.actor, scope.courseId));
  if (!saved) return { buffers: {} };
  if (saved.courseRevision !== scope.courseRevision || saved.draftRevision !== revision)
    return { buffers: {}, conflict: true };
  const points = new Set(map.chapters.flatMap(chapter => chapter.nodes.map(node => node.id)));
  return {
    info: saved.title === undefined && saved.targetOutcome === undefined ? undefined : {
      title: saved.title ?? course.title, targetOutcome: saved.targetOutcome ?? course.targetOutcome ?? "",
    },
    buffers: Object.fromEntries(Object.entries(saved.buffers).filter(([id]) => points.has(id))),
  };
}

export function discardCourseEditorInputs(scope?: Scope) {
  if (!scope) return;
  try { sessionStorage.removeItem(keyFor(scope.actor, scope.courseId)); } catch { /* Storage can be disabled. */ }
}

export function retainCourseEditorInputs(scope: Scope | undefined, revision: number, course: Course, { info, buffers }: Inputs) {
  if (!scope) return;
  const title = info?.title === course.title ? undefined : info?.title;
  const targetOutcome = info?.targetOutcome === (course.targetOutcome ?? "") ? undefined : info?.targetOutcome;
  if (title === undefined && targetOutcome === undefined && !Object.keys(buffers).length) return discardCourseEditorInputs(scope);
  try {
    sessionStorage.setItem(keyFor(scope.actor, scope.courseId), JSON.stringify({
      ...scope, draftRevision: revision, expires: Date.now() + lifetime, title, targetOutcome, buffers,
    }));
  } catch {
    // Keep editing in memory, but never offer to restore a superseded copy.
    discardCourseEditorInputs(scope);
  }
}

// New-course text lives only until creation or explicit discard. No course
// has an empty identifier, so this cannot be restored by an existing editor.
export type NewCourseText = { title:string; goal:string; description:string };
export function readNewCourseText(actor:string):NewCourseText {
  const item=read(keyFor(actor,""));
  return {title:item?.title??"",goal:item?.targetOutcome??"",description:item?.buffers.description??""};
}
export function keepNewCourseText(actor:string, text:NewCourseText) {
  retainCourseEditorInputs({actor, courseId:"", courseRevision:""},0,{title:"",targetOutcome:""},{
    info:{title:text.title,targetOutcome:text.goal}, buffers:text.description?{description:text.description}:{},
  });
}
