import type { WindingStepInput } from "../immersive/courseTreeLayout";
import type { ClassCourseMap } from "./courseMap";

export type CourseStop = WindingStepInput & { nodeId: string; taskId?: string };

export function orderedCoverage(map: ClassCourseMap) {
  const seen = new Set<string>();
  const sequence = map.chapters.flatMap((chapter, index) =>
    chapter.nodes.flatMap((node) => {
      if (seen.has(node.id)) return [];
      seen.add(node.id);
      return [
        {
          node,
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          chapterNumber: index + 1,
        },
      ];
    }),
  );
  const last = new Map(
    sequence.flatMap(({ node }) =>
      node.tasks.map((t) => [t.id, node.id] as const),
    ),
  );
  return { sequence, last };
}

// Presentation only. Eligibility, knowledge acquisition and submissions remain
// owned by the corresponding services. A shared task appears at its last coverage.
export function courseStops(
  map: ClassCourseMap,
  learned: ReadonlySet<string>,
  role: "design" | "preview" | "learner",
  taskStates?: ReadonlyMap<string, string>,
  learning?: ReadonlySet<string>,
  pointsOnly = false,
  optional?: ReadonlySet<string>,
) {
  const { sequence, last } = orderedCoverage(map);
  const steps: CourseStop[] = [];
  for (const { node, ...chapter } of sequence) {
    const done = learned.has(node.id);
    steps.push({
      ...chapter,
      id: node.id,
      nodeId: node.id,
      title: node.title,
      kind: "micro",
      status: done ? "done" : "ready",
      learned: done,
      stateLabel:
        role === "design"
          ? "知识点"
          : optional?.has(node.id) ? "选学" : done
            ? "已学"
            : learning?.has(node.id)
              ? "学习中"
              : "未开始",
      meta: node.materials.length
        ? node.materials.length + " 份材料"
        : undefined,
    });
    if (pointsOnly) continue;
    for (const task of node.tasks) {
      if (last.get(task.id) !== node.id) continue;
      last.delete(task.id);
      const label = taskStates?.get(task.id);
      const locked = !!taskStates && !label;
      steps.push({
        ...chapter,
        id: "assignment:" + task.id,
        taskId: task.id,
        nodeId: node.id,
        title: task.title,
        kind: "practice",
        status: locked ? "locked" : label === "已通过" ? "done" : "ready",
        stateLabel:
          label ??
          (locked ? "尚未布置" : role === "design" ? "编辑任务" : "预览任务"),
        meta: "动手任务",
      });
    }
  }
  const current =
    role === "design"
      ? undefined
      : steps.find((s) => s.status === "ready" && !optional?.has(s.nodeId) && s.stateLabel !== "待评价");
  if (current) current.status = "current";
  return { steps, current };
}
