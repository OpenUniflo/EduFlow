import type { KnowledgeGraph } from "@/features/knowledge/types";
import type { CourseAuthoringDraftState } from "../authoring/courseAuthoringDraft";
import type { CourseRuntimeData } from "../runtime/courseRuntime";
import { copyReferencedPoint, type PointReference } from "./reference";

// Review existing placements without adding positions or changing their order.
// This proposes a new binding for future class editions only.
export function platformReferences(
  state: CourseAuthoringDraftState,
  covered: readonly string[],
  graph: KnowledgeGraph,
  runtime?: CourseRuntimeData,
) {
  const originals = new Map(
    graph.nodes
      .filter((n) => n.scope === "global" && n.status === "active")
      .map((n) => [n.id, n]),
  );
  const local = new Set(
    state.addedKnowledgeCandidates.map((point) => point.id),
  );
  const pointReferences: Record<string, PointReference> = {};
  const learningNotes = { ...state.learningNotes };
  const pending: string[] = [];
  const copies: Record<string, string> = {};
  for (const id of new Set(covered)) {
    const node = originals.get(id);
    if (!node && id.startsWith("draft-") && local.has(id)) continue;
    if (!node?.currentRevisionId)
      throw Error("有学习点的来源不可用，请核对课程后再发班。");
    const prior = state.pointReferences?.[id];
    if (prior) {
      pointReferences[id] = prior;
      continue;
    }
    const text = learningNotes[id];
    if (text !== undefined && text !== node.description) {
      if (!runtime) throw Error("旧正文有改动，需要独立副本。");
      if (state.microPaths?.some((path) => path.knowledgeId === id))
        throw Error("「" + node.title + "」有课程小练习，请先核对步骤和版本。");
      copies[id] = text;
    }
    delete learningNotes[id];
    pending.push(id);
    pointReferences[id] = {
      revisionId: node.currentRevisionId,
      title: node.title,
      description: node.description,
      supplement: "",
    };
  }
  return {
    pending,
    copies,
    next: { ...state, pointReferences, learningNotes },
  };
}

export function prunePlatformReferences(
  state: CourseAuthoringDraftState,
  covered: readonly string[],
) {
  if (!state.pointReferences) return state;
  const ids = new Set(covered);
  return {
    ...state,
    pointReferences: Object.fromEntries(
      Object.entries(state.pointReferences).filter(([id]) => ids.has(id)),
    ),
  };
}

export function acceptPlatformReferences(
  proposal: ReturnType<typeof platformReferences>,
  runtime: CourseRuntimeData,
  createId = () => "draft-knowledge-" + crypto.randomUUID(),
) {
  let result: CourseAuthoringDraftState = proposal.next;
  for (const [source, body] of Object.entries(proposal.copies)) {
    const positions = runtime.curriculumCoverages.filter(
      (item) => item.nodeId === source,
    );
    const chapterId = runtime.lessons.find(
      (lesson) => lesson.id === positions[0]?.lessonId,
    )?.chapterId;
    if (!chapterId || result.courseId !== runtime.course.id)
      throw Error("学习点位置已改变，请重新核对。");
    const id = createId();
    const prepared = {
      ...result,
      assignments: result.assignments ?? runtime.assignments,
      assignmentCoverages:
        result.assignmentCoverages ?? runtime.assignmentCoverages,
      addedKnowledgeNodeIds: [
        ...result.addedKnowledgeNodeIds.filter((n) => n.nodeId !== source),
        { nodeId: source, chapterId },
      ],
    };
    result = copyReferencedPoint(prepared, source, id, body);
    result = {
      ...result,
      removedKnowledgeNodeIds: [
        ...new Set([...result.removedKnowledgeNodeIds, source]),
      ],
      addedKnowledgeCandidates: result.addedKnowledgeCandidates.map((c) =>
        c.id === id
          ? { ...c, replacedCoverageIds: positions.map((p) => p.id) }
          : c,
      ),
    };
  }
  return result;
}

/** A platform placement can originate in a published lesson, not just a draft addition. */
export function editPlatformPoint(
  state: CourseAuthoringDraftState,
  runtime: CourseRuntimeData,
  node: string,
  text: string,
  copyId?: string,
): CourseAuthoringDraftState {
  if (state.courseId !== runtime.course.id || !runtime.curriculumCoverages.some(c => c.nodeId === node))
    throw Error("学习点位置已改变，请重新核对。");
  const ref = state.pointReferences?.[node];
  if (ref && !copyId) {
    return {...state, pointReferences: {...state.pointReferences, [node]: {...ref, supplement: text}}};
  }
  if (ref && copyId) {
    if (runtime.curriculumCoverages.some(c => c.nodeId === copyId))
      throw Error("副本标识已存在，请重新打开课程。");
    return acceptPlatformReferences({
      next: {...state, pointReferences: {...state.pointReferences}, learningNotes: {...state.learningNotes}},
      copies: {[node]: text}, pending: [],
    }, runtime, () => copyId);
  }
  if (copyId || !state.addedKnowledgeCandidates.some(c => c.id === node && c.copiedFrom))
    throw Error("请先核对学习点来源。");
  return {
    ...state,
    learningNotes: {...state.learningNotes, [node]: text},
    addedKnowledgeCandidates: state.addedKnowledgeCandidates.map(c =>
      c.id === node ? {...c, description: text} : c),
  };
}
