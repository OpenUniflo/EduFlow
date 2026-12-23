import type { CourseAuthoringDraftState } from "./courseAuthoringDraft";

// null means optional. Zero still requires an explicit reading confirmation.
export function readingRequirement(state: CourseAuthoringDraftState, node: string) {
  return state.requiredReadings?.includes(node) ? state.readingSeconds?.[node] ?? 0 : null;
}

export function validReading(body: string, seconds: number | null) {
  return seconds === null || (!!body.trim() && Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= 86400);
}

export function setReadingRequirement(state: CourseAuthoringDraftState, node: string, seconds: number | null) {
  const own = state.addedKnowledgeCandidates.find(item => item.id === node);
  if (!own || state.pointReferences?.[node] || state.addedKnowledgeNodeIds.some(item => item.nodeId === node))
    throw Error("修改原点阅读要求前，请先创建独立副本。");
  if (!validReading(state.learningNotes?.[node] ?? own.description ?? "", seconds))
    throw Error("必读正文不能为空，最低阅读时长须为 0 至 86400 之间的整数秒。");
  const requiredReadings = (state.requiredReadings ?? []).filter(id => id !== node);
  const readingSeconds = {...state.readingSeconds};
  delete readingSeconds[node];
  if (seconds !== null) {
    requiredReadings.push(node);
    if (seconds) readingSeconds[node] = seconds;
  }
  return {...state, requiredReadings, readingSeconds};
}
