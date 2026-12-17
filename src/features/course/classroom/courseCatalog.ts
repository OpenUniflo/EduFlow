import type { KnowledgeGraph } from "@/features/knowledge/types";
import type {
  CourseAssignment,
  UserAssignmentState,
  UserCourseState
} from "@/features/course/types";
import type { UserKnowledgeStatus } from "@/features/profile/types";
import type { CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import type { CourseMapNode, ClassCourseMap } from "./courseMap";
import type { StudentDelivery } from "./model";
import { roundOrder, studentTaskStatus } from "./studentCourseTasks";

/**
 * A class issues one Course to one teaching class. A learner may hold several
 * deliveries (one per task, and older rounds after a reissue), so the Course
 * entry is grouped by (class, course), exactly like My Courses groups an
 * ordinary Course instead of listing every assignment row.
 */
export type StudentCourseGroup = {
  key: string;
  classId: string;
  courseId: string;
  className: string;
  courseTitle: string;
  /** Latest issued teaching revision, used as the Course entry's version. */
  revision: number;
  /** Representative delivery used to open the latest issued Course map. */
  deliveryId: string;
  deliveredAt: string;
  deliveries: StudentDelivery[];
  taskCount: number;
};

export type StudentCourseVersion = {
  revision: number;
  deliveryId: string;
  deliveredAt: string;
  taskCount: number;
};

function deliveryTime(delivery: StudentDelivery) {
  const time = Date.parse(delivery.publishedAt);
  return Number.isFinite(time) ? time : 0;
}

function newestFirst(left: StudentDelivery, right: StudentDelivery) {
  return deliveryTime(right) - deliveryTime(left)
    || right.revision - left.revision
    || right.id.localeCompare(left.id);
}

export function studentCourseKey(classId: string, courseId: string) {
  return `${classId}\u0000${courseId}`;
}

export function classroomArchiveCourseId(classId: string, courseId: string) {
  return `class:${classId}:${courseId}`;
}

/**
 * Group deliveries without losing their version history. The newest published
 * delivery is the representative Course entry; every delivery stays available
 * for the Course page's version selector and returned-task history.
 */
export function groupStudentDeliveries(deliveries: readonly StudentDelivery[]): StudentCourseGroup[] {
  const grouped = new Map<string, StudentDelivery[]>();
  for (const delivery of deliveries) {
    const key = studentCourseKey(delivery.classId, delivery.courseId);
    const rows = grouped.get(key);
    if (rows) rows.push(delivery);
    else grouped.set(key, [delivery]);
  }
  return Array.from(grouped, ([key, rows]) => {
    const ordered = [...rows].sort(newestFirst);
    const representative = ordered[0];
    const taskIds = [...new Set(ordered.map((row) => row.taskId))];
    return {
      key,
      classId: representative.classId,
      courseId: representative.courseId,
      className: representative.className,
      courseTitle: representative.courseTitle,
      revision: representative.revision,
      deliveryId: representative.id,
      deliveredAt: representative.publishedAt,
      deliveries: ordered,
      taskCount: taskIds.length
    };
  }).sort((left, right) =>
    right.deliveredAt.localeCompare(left.deliveredAt)
    || left.courseTitle.localeCompare(right.courseTitle, "zh-Hans-CN")
    || left.className.localeCompare(right.className, "zh-Hans-CN")
  );
}

/** Every issued revision, newest first, with one stable delivery to open it. */
export function studentCourseVersions(deliveries: readonly StudentDelivery[]): StudentCourseVersion[] {
  const ordered = [...deliveries].sort(newestFirst);
  const versions = new Map<number, StudentCourseVersion>();
  for (const row of ordered) {
    if (versions.has(row.revision)) continue;
    versions.set(row.revision, {
      revision: row.revision,
      deliveryId: row.id,
      deliveredAt: row.publishedAt,
      taskCount: new Set(ordered.filter((item) => item.revision === row.revision).map((item) => item.taskId)).size
    });
  }
  return [...versions.values()].sort((left, right) => right.revision - left.revision);
}

function classroomStatus(status: NonNullable<StudentDelivery["latest"]>["status"] | undefined, started: boolean): UserAssignmentState["status"] {
  if (status === "accepted" || status === "needs_revision" || status === "submitted") return status;
  return started ? "started" : "not_started";
}

function classScope(classId: string, courseId: string, revision: number) {
  return `classroom:${classId}:${courseId}:${revision}`;
}

/**
 * Adapt the versioned class Course map into the ordinary Course runtime
 * contract. Only facts present in the issued map are used: chapter/node order,
 * real node titles and bodies, the map's relations, task titles and material
 * bodies/versions. Missing global knowledge metadata stays missing.
 */
export function classroomCourseRuntime(
  map: ClassCourseMap,
  classId: string,
  courseId: string,
  revision: number
): CourseRuntimeData {
  const scope = classScope(classId, courseId, revision);
  const chapters = map.chapters.map((chapter, index) => ({
    id: `${scope}:chapter:${chapter.id}`,
    courseId,
    title: chapter.title,
    description: "",
    order: index,
    color: "var(--brand)",
    outcome: ""
  }));
  const lessons = map.chapters.map((chapter, index) => ({
    id: `${scope}:lesson:${chapter.id}`,
    courseId,
    chapterId: chapters[index].id,
    title: chapter.title,
    order: index
  }));
  const curriculumCoverages: CourseRuntimeData["curriculumCoverages"] = [];
  const assignments = new Map<string, CourseAssignment>();
  const assignmentCoverages: CourseRuntimeData["assignmentCoverages"] = [];
  const materials = new Map<string, CourseRuntimeData["materials"][number]>();
  const materialCoverages: CourseRuntimeData["materialKnowledgeCoverages"] = [];
  const coveredAssignmentPairs = new Set<string>();
  const coveredMaterialPairs = new Set<string>();

  map.chapters.forEach((chapter, chapterIndex) => {
    const lesson = lessons[chapterIndex];
    const seenInChapter = new Set<string>();
    chapter.nodes.forEach((node) => {
      if (seenInChapter.has(node.id)) return;
      seenInChapter.add(node.id);
      curriculumCoverages.push({
        id: `${scope}:coverage:${chapter.id}:${node.id}`,
        courseId,
        lessonId: lesson.id,
        nodeId: node.id,
        role: "introduce",
        order: curriculumCoverages.filter((coverage) => coverage.lessonId === lesson.id).length
      });
      node.tasks.forEach((task) => {
        if (!assignments.has(task.id)) {
          assignments.set(task.id, {
            id: task.id,
            courseId,
            order: assignments.size,
            title: task.title,
            description: "",
            requirements: [],
            expectedOutput: "",
            acceptanceCriteria: [],
            mode: "workflow"
          });
        }
        const pair = `${task.id}:${node.id}`;
        if (!coveredAssignmentPairs.has(pair)) {
          coveredAssignmentPairs.add(pair);
          assignmentCoverages.push({
            id: `${scope}:assignment-coverage:${task.id}:${node.id}`,
            assignmentId: task.id,
            nodeId: node.id,
            role: "practice",
            required: false
          });
        }
      });
      node.materials.forEach((material) => {
        if (!materials.has(material.id)) {
          materials.set(material.id, {
            id: material.id,
            courseId,
            order: materials.size,
            title: material.title,
            type: "document",
            segments: [{
              id: "body",
              order: 0,
              title: "正文",
              content: { lead: material.content }
            }]
          });
        }
        const pair = `${material.id}:${node.id}`;
        if (!coveredMaterialPairs.has(pair)) {
          coveredMaterialPairs.add(pair);
          materialCoverages.push({
            id: `${scope}:material-coverage:${material.id}:${node.id}`,
            materialId: material.id,
            segmentId: "body",
            nodeId: node.id,
            role: "explain"
          });
        }
      });
    });
  });

  return {
    course: {
      id: courseId,
      title: map.title,
      description: "",
      lifecycle: "published",
      courseType: "standard",
      classScoped: true
    },
    curriculum: {
      id: `${scope}:curriculum`,
      courseId,
      generationMode: "manual"
    },
    chapters,
    lessons,
    curriculumCoverages,
    curriculumSequences: [],
    assignments: [...assignments.values()],
    assignmentCoverages,
    assignmentDependencies: [],
    chapterOutcomes: [],
    assignmentOutcomeCompositions: [],
    finalProjects: [],
    finalProjectOutcomeCompositions: [],
    materials: [...materials.values()],
    materialKnowledgeCoverages: materialCoverages,
    revision: scope
  };
}

// A delivery in the route identifies the map. Only an explicit task link selects a past round.
export function deliveryAt(rows: StudentDelivery[], revision: number, latestRevision: number) {
  return rows.filter(d => d.revision === revision || (revision === latestRevision && d.revision < revision)).sort(roundOrder)[0];
}

/** Build the class-scoped learner projection from the server-verified map rows. */
export function classroomCourseState(
  map: ClassCourseMap,
  deliveries: readonly StudentDelivery[],
  owner: string,
  revision: number
): UserCourseState {
  const assignmentStates: Record<string, UserAssignmentState> = {};
  const ordered = [...deliveries].sort(newestFirst);
  for (const task of map.chapters.flatMap((chapter) => chapter.nodes.flatMap((node) => node.tasks))) {
    if (assignmentStates[task.id]) continue;
    const rows = ordered.filter((delivery) => delivery.taskId === task.id);
    const current = deliveryAt(rows, revision, ordered[0]?.revision);
    if (!current) continue;
    assignmentStates[task.id] = {
      assignmentId: task.id,
      status: classroomStatus(current.latest?.status, current.started),
      updatedAt: current.latest?.created_at ?? current.publishedAt
    };
  }
  const updatedAt = ordered[0]?.latest?.created_at ?? ordered[0]?.publishedAt ?? "";
  return {
    userId: owner,
    courseId: ordered[0]?.courseId ?? "",
    isActive: true,
    assignmentStates,
    materialStates: {},
    updatedAt
  };
}

export type ClassroomMaterial = CourseMapNode["materials"][number];

export type ClassroomCourseSource = {
  courseId: string;
  deliveryId: string;
  classId: string;
  className: string;
  revision: number;
  runtime: CourseRuntimeData;
  graph: KnowledgeGraph;
  courseState: UserCourseState;
  learnedNodeIds: ReadonlySet<string>;
  statuses: ReadonlyMap<string, UserKnowledgeStatus>;
  statusForTask(taskId: string): string | undefined;
  deliveriesForTask(taskId: string): StudentDelivery[];
  currentDelivery(taskId: string): StudentDelivery | undefined;
  materialsForNode(nodeId: string): ClassroomMaterial[];
  openTask(taskId: string, deliveryId?: string): void;
};

export function buildClassroomCourseSource(input: {
  map: ClassCourseMap;
  classId: string;
  courseId: string;
  className: string;
  revision: number;
  deliveryId: string;
  owner: string;
  graph: KnowledgeGraph;
  statuses: readonly { nodeId: string; status: UserKnowledgeStatus }[];
  deliveries: readonly StudentDelivery[];
  openDelivery(deliveryId: string): void;
}): ClassroomCourseSource {
  const graph = input.graph;
  const deliveries = input.deliveries.filter(d => d.classId === input.classId && d.courseId === input.courseId);
  const runtime = classroomCourseRuntime(input.map, input.classId, input.courseId, input.revision);
  const courseState = classroomCourseState(input.map, deliveries, input.owner, input.revision);
  const statusRows = input.statuses;
  const statuses = new Map(statusRows.map(row => [row.nodeId, row.status]));
  const learnedNodeIds = new Set(statusRows.filter(row => ["learned", "practicing", "mastered"].includes(row.status)).map(row => row.nodeId));
  const ordered = [...deliveries].sort(newestFirst);
  const nodeMaterials = new Map(input.map.chapters.flatMap((chapter) =>
    chapter.nodes.map((node) => [node.id, node.materials] as const)
  ));
  const deliveriesForTask = (taskId: string) => ordered.filter((delivery) => delivery.taskId === taskId);
  const currentDelivery = (taskId: string) => {
    const rows = deliveriesForTask(taskId);
    return deliveryAt(rows, input.revision, ordered[0]?.revision);
  };
  return {
    courseId: input.courseId,
    deliveryId: input.deliveryId,
    classId: input.classId,
    className: input.className,
    revision: input.revision,
    runtime,
    graph,
    courseState,
    learnedNodeIds,
    statuses,
    statusForTask: (taskId) => {
      const delivery = currentDelivery(taskId);
      return delivery ? studentTaskStatus(delivery) : undefined;
    },
    deliveriesForTask,
    currentDelivery,
    materialsForNode: (nodeId) => nodeMaterials.get(nodeId) ?? [],
    openTask: (taskId, deliveryId) => {
      const target = deliveryId ? ordered.find((delivery) => delivery.id === deliveryId && delivery.taskId === taskId) : currentDelivery(taskId);
      if (target) input.openDelivery(target.id);
    }
  };
}
