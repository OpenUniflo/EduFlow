import { sameInput } from "../classroom/model.js";
import type { MicroLearningPath } from "@/features/learning/micro/microLearning";
import type { CourseAuthoringDraftState } from "./courseAuthoringDraft";

/** Only a path visible in the edited point may be removed. Missing paths in an
 * older snapshot never imply that other course content should be retired. */
export function editCourseMicro(
  state: CourseAuthoringDraftState,
  point: string,
  paths: MicroLearningPath[],
) {
  const before = state.microPaths ?? [];
  const edits = new Map(state.microEdits?.map((row) => [row.id, row]));
  for (const previous of before) {
    if (
      previous.knowledgeId !== point ||
      paths.some((path) => path.id === previous.id)
    )
      continue;
    if (previous.revision)
      edits.set(previous.id, {
        id: previous.id,
        revision: previous.revision,
        archive: true,
      });
    else edits.delete(previous.id);
  }
  for (const path of paths) {
    if (
      path.knowledgeId !== point ||
      before.find((old) => old.id === path.id) === path
    )
      continue;
    edits.set(path.id, { id: path.id, revision: path.revision });
  }
  return {
    ...state,
    microPaths: paths,
    microEdits: [...edits.values()],
    microPathsEdited: edits.size > 0,
  };
}

/** The retired version owns its original step IDs and attempts. Remap both
 * navigation targets within the new path. Reject external links. */
export function replaceCourseMicro(
  path: MicroLearningPath,
  makeId: (prefix: string) => string,
): MicroLearningPath {
  const id = makeId("micro");
  const steps = new Map(
    path.units.flatMap((unit) =>
      unit.steps.map((step) => [step.id, makeId("micro-step")] as const),
    ),
  );
  function target(old?: string) {
    if (!old) return undefined;
    const next = steps.get(old);
    if (!next) throw Error("有步骤指向其他路径，请先核对跳转。");
    return next;
  }
  return {
    ...path,
    id,
    status: "draft",
    revision: undefined,
    units: path.units.map((unit) => ({
      ...unit,
      id: makeId("micro-unit"),
      pathId: id,
      steps: unit.steps.map((step) => ({
        ...step,
        id: steps.get(step.id)!,
        transition: step.transition && {
          nextStepId: target(step.transition.nextStepId),
          retryStepId: target(step.transition.retryStepId),
        },
      })),
    })),
  };
}

/** Older full-course drafts had no removal list. Keep missing published paths
 * and never manufacture a base revision for edits from an unsourced snapshot. */
export function resumeCourseMicro<T extends {id:string}>(
  state: CourseAuthoringDraftState,
  published: T[],
) {
  if (!state.microPathsEdited) return { ...state, microPaths: published };
  const saved = state.microPaths ?? [];
  const edits =
    state.microEdits ??
    saved
      .filter((path) => {
        const base = published.find((row) => row.id === path.id);
        return !base || !sameInput(base, path);
      })
      .map(({ id, revision }) => ({ id, revision }));
  const marked = new Set(edits.map((row) => row.id));
  return {
    ...state,
    microEdits: edits,
    microPathsEdited: edits.length > 0,
    microPaths: [
      ...published.filter((row) => !marked.has(row.id)),
      ...saved.filter((row) => marked.has(row.id)),
    ],
  };
}
