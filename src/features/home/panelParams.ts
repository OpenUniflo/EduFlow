import type { RightPanel } from "./rightPanel";

const OBJECT_KEYS = [
  "object",
  "objectCourseId",
  "objectChapterId",
  "objectNodeId",
  "objectMaterialId",
  "objectSegmentId",
  "objectAssignmentId",
  "objectTaskRevision",
  "objectAttemptId",
  "objectResultId",
  "objectEdition",
  "objectLessonId",
  "objectPositionId",
  "objectVisit",
  "objectMessageId",
  "from",
  "fromMessage"
] as const;

/**
 * One address for the open right panel. The same parser restores it after a
 * refresh or after returning from an object's dedicated page.
 */
export function rightPanelFromParams(params: URLSearchParams): RightPanel {
  const object = params.get("object");
  const courseId = params.get("objectCourseId") ?? undefined;
  if (object === "route" && courseId) {
    const chapterId = params.get("objectChapterId") ?? undefined;
    const nodeId = params.get("objectNodeId") ?? undefined;
    return { kind: "route", courseId, ...(chapterId ? { chapterId } : {}), ...(nodeId ? { nodeId } : {}) };
  }
  if (object === "practice" && courseId) {
    if(["object","objectCourseId","objectAssignmentId","objectTaskRevision","objectAttemptId","objectResultId","objectEdition","objectNodeId",
      "objectChapterId","objectLessonId","objectPositionId","objectVisit"].some(key=>params.getAll(key).length>1))return {kind:"none"};
    const assignmentId = params.get("objectAssignmentId") ?? undefined;
    const attemptId = params.get("objectAttemptId") ?? undefined;
    const resultId = params.get("objectResultId") ?? undefined;
    const revision = params.get("objectTaskRevision") ?? undefined;
    if (revision!==undefined && (!revision.trim() || attemptId!==undefined || params.has("objectEdition")))return {kind:"none"};
    if (attemptId !== undefined && !attemptId.trim() || resultId !== undefined && (!attemptId || !resultId.trim())) return { kind: "none" };
    const field=(key:string)=>params.getAll(key).length===1?params.get(key)!:"";
    const advice=params.has("objectEdition")?{
      edition:field("objectEdition"),point:field("objectNodeId"),
      ...(params.has("objectChapterId")?{chapterId:field("objectChapterId")}:{}),
      ...(params.has("objectLessonId")?{lessonId:field("objectLessonId")}:{}),
      ...(params.has("objectPositionId")?{positionId:field("objectPositionId")}:{}),
      ...(field("objectVisit")==="1"?{direct:true}:{}),
    }:undefined;
    if (assignmentId) return { kind: "practice", courseId, assignmentId, title: "", ...(revision ? { revision } : {}), ...(resultId ? { resultId } : {}), ...(attemptId ? { attemptId } : advice?{advice}:{}) };
  }
  if (object === "material" && courseId) {
    if (["object","objectCourseId","objectMaterialId","objectSegmentId","objectEdition"].some(key => params.getAll(key).length > 1)) return { kind: "none" };
    const revision = params.get("objectEdition") ?? undefined;
    const materialId = params.get("objectMaterialId") ?? undefined;
    const segmentId = params.get("objectSegmentId") ?? undefined;
    if (materialId) return { kind: "material", courseId, materialId, ...(revision ? { revision } : {}), ...(segmentId ? { segmentId } : {}) };
  }
  if (object === "knowledge") {
    const nodeId = params.get("objectNodeId") ?? undefined;
    if (nodeId) return { kind: "knowledge", nodeId };
  }
  if (object === "records") return { kind: "records" };
  if (object === "brief") {
    const messageId = params.get("objectMessageId") ?? undefined;
    if (messageId) return { kind: "brief", messageId };
  }
  if (params.get("panel") === "1") return { kind: "my" };
  return { kind: "none" };
}

export function rightPanelParams(params: URLSearchParams, panel: RightPanel): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of OBJECT_KEYS) next.delete(key);
  next.delete("panel");
  switch (panel.kind) {
    case "my": next.set("panel", "1"); break;
    case "route":
      next.set("object", "route");
      next.set("objectCourseId", panel.courseId);
      if (panel.chapterId) next.set("objectChapterId", panel.chapterId);
      if (panel.nodeId) next.set("objectNodeId", panel.nodeId);
      break;
    case "practice":
      next.set("object", "practice");
      next.set("objectCourseId", panel.courseId);
      next.set("objectAssignmentId", panel.assignmentId);
      if (panel.attemptId) {
        next.set("objectAttemptId", panel.attemptId);
        if (panel.resultId) next.set("objectResultId",panel.resultId);
      }
      else if(panel.revision)next.set("objectTaskRevision",panel.revision);
      else if(panel.advice){
        const {edition,point,chapterId,lessonId,positionId,direct}=panel.advice;
        next.set("objectEdition",edition);
        next.set("objectNodeId",point);
        if(chapterId!==undefined)next.set("objectChapterId",chapterId);
        if(lessonId!==undefined)next.set("objectLessonId",lessonId);
        if(positionId!==undefined)next.set("objectPositionId",positionId);
        if(direct)next.set("objectVisit","1");
      }
      break;
    case "material":
      next.set("object", "material");
      next.set("objectCourseId", panel.courseId);
      next.set("objectMaterialId", panel.materialId);
      if (panel.revision) next.set("objectEdition", panel.revision);
      if (panel.segmentId) next.set("objectSegmentId", panel.segmentId);
      break;
    case "knowledge":
      next.set("object", "knowledge");
      next.set("objectNodeId", panel.nodeId);
      break;
    case "records": next.set("object", "records"); break;
    case "brief":
      next.set("object", "brief");
      next.set("objectMessageId", panel.messageId);
      break;
    case "micro":
      // The Micro form owns `micro`/`view`/`card`; the panel stack only adds history.
      break;
    case "none": break;
  }
  return next;
}

/** Entering a Course from My returns to its list, not the intermediate route. */
export function courseRouteEntry(location: { pathname: string; search: string; hash: string }, previous: RightPanel) {
  const { pathname, search, hash } = location;
  if (previous.kind !== "my") {
    return { entrySource: "home", entryReturnTo: pathname + search + hash } as const;
  }
  const params = rightPanelParams(new URLSearchParams(search), previous);
  return { entrySource: "my", entryReturnTo: pathname + "?" + params.toString() + hash } as const;
}
