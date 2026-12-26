import type { MicroLearningPath } from "@/features/learning/micro/microLearning";
import type { IssuedMicro } from "../classroom/courseRelease";

export type IssuedMicroVersion = Omit<IssuedMicro, "started" | "completedAt"> & {draftId?:string};

/** An issued edition supplies the complete allowed list, even when empty.
 * Never substitute a newer version or a similarly named course activity. */
export function previewMicroChoices(
  paths: MicroLearningPath[],
  pointId: string,
  issued?: readonly IssuedMicroVersion[],
) {
  const local = paths.filter(
    (path) =>
      path.knowledgeId === pointId &&
      path.mode === "learn" &&
      path.status !== "archived",
  );
  const choices = issued
    ? issued
        .filter((row) => row.pointId === pointId)
        .map((row) => ({
          ...row,revision:row.draftId ? undefined : row.revision,
          path: row.available
            ? local.find(
                (path) =>
                  (row.draftId ? path.id === row.draftId && path.required === row.required :
                    path.id === row.id && path.status === "published" && path.revision === row.revision) &&
                  path.courseId === row.sourceCourseId &&
                  path.scope === (row.sourceCourseId ? "course" : "global"),
              )
            : undefined,
        }))
    : local.map((path) => ({ ...path, sourceCourseId: path.courseId, path }));
  return choices.map(
    ({ path, id, title, required, sourceCourseId, revision }) => ({
      id,
      path,
      label: [
        sourceCourseId ? "本课追加" : "共享内容",
        title,
        required ? "必修" : "选学",
        revision ? "v" + revision : "草稿",
      ].join(" · "),
    }),
  );
}
