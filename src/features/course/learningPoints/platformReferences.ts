import type { KnowledgeGraph } from "@/features/knowledge/types";
import type { CourseAuthoringDraftState } from "../authoring/courseAuthoringDraft";
import type { PointReference } from "./reference";

// Review existing placements without adding positions or changing their order.
// This proposes a new binding for future class editions only.
export function platformReferences(
  state: CourseAuthoringDraftState,
  covered: readonly string[],
  graph: KnowledgeGraph,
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
    if (text !== undefined && text !== node.description)
      throw Error(
        "「" + node.title + "」的旧正文与原文不同，请先核对并转为独立副本。",
      );
    delete learningNotes[id];
    pending.push(id);
    pointReferences[id] = {
      revisionId: node.currentRevisionId,
      title: node.title,
      description: node.description,
      supplement: "",
    };
  }
  return { pending, next: { ...state, pointReferences, learningNotes } };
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
