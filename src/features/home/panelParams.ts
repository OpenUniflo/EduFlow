import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { isCoursePanel, type CoursePanel, type RightPanel } from "./rightPanel";

/** The native link and the route panel share the same authorized destination. */
export function coursePageHref(target: { deliveryId: string } | { courseId: string; chapterId?: string; edition?: string }) {
  if ("deliveryId" in target) return `/classwork/${encodeURIComponent(target.deliveryId)}/course`;
  const { courseId, chapterId, edition } = target;
  const path = chapterId
    ? `/courses/${encodeURIComponent(courseId)}/chapters/${encodeURIComponent(chapterId)}`
    : `/courses/${encodeURIComponent(courseId)}`;
  return coursePreviewEnabled && edition ? path + "?" + new URLSearchParams({ edition }) : path;
}

const OBJECT_KEYS = [
  "object",
  "objectCourseId",
  "objectClassId",
  "objectDeliveryId",
  "myScroll",
  "myPageScroll",
  "courseOrigin",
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
  if (object === "route" || object === "class-route") {
    if (!courseId?.trim() || ["object", "objectCourseId", "objectEdition", "objectClassId", "objectDeliveryId"]
      .some(key => params.getAll(key).length > 1)) return { kind: "none" };
    const edition = params.get("objectEdition");
    const scroll = Number(params.get("myScroll"));
    const pageScroll = Number(params.get("myPageScroll"));
    const origin = params.getAll("myScroll").length === 1 && params.get("from") === "my" && Number.isFinite(scroll) && scroll >= 0
      ? { myScroll: scroll, ...(params.getAll("myPageScroll").length === 1 && Number.isFinite(pageScroll) && pageScroll >= 0 ? { myPageScroll: pageScroll } : {}) } : {};
    if (object === "class-route") {
      const classId = params.get("objectClassId");
      const deliveryId = params.get("objectDeliveryId");
      if (!classId?.trim() || !deliveryId?.trim() || !edition || !/^(0|[1-9]\d*)$/.test(edition) ||
          !Number.isSafeInteger(Number(edition))) return { kind: "none" };
      return { kind: "class-route", courseId, classId, deliveryId, revision: Number(edition), ...origin };
    }
    if (params.has("objectClassId") || params.has("objectDeliveryId") || (edition !== null && !edition.trim())) return { kind: "none" };
    const chapterId = params.get("objectChapterId") ?? undefined;
    const nodeId = params.get("objectNodeId") ?? undefined;
    return { kind: "route", courseId, ...(chapterId ? { chapterId } : {}), ...(nodeId ? { nodeId } : {}), ...(edition ? { edition } : {}), ...origin };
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
    case "class-route":
    case "route":
      next.set("object", panel.kind);
      next.set("objectCourseId", panel.courseId);
      if (panel.myScroll !== undefined) next.set("myScroll", String(panel.myScroll));
      if (panel.myPageScroll !== undefined) next.set("myPageScroll", String(panel.myPageScroll));
      if (panel.kind === "class-route") {
        next.set("objectClassId", panel.classId);
        next.set("objectDeliveryId", panel.deliveryId);
        next.set("objectEdition", String(panel.revision));
        break;
      }
      if (panel.edition) next.set("objectEdition", panel.edition);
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

/** A presentation bookmark, never part of the task address or its authorization.
 * Serialize just the course panel, without the conversation or another bookmark. */
export function setCourseOrigin(params: URLSearchParams, course: CoursePanel, fromMy: boolean) {
  const origin = rightPanelParams(new URLSearchParams(), course);
  if (fromMy) origin.set("from", "my");
  params.set("courseOrigin", origin.toString());
}

export function courseOrigin(params: URLSearchParams, current: RightPanel) {
  if ((current.kind !== "practice" && current.kind !== "my") || params.getAll("courseOrigin").length !== 1) return;
  const origin = new URLSearchParams(params.get("courseOrigin")!);
  const course = rightPanelFromParams(origin);
  if (!isCoursePanel(course)) return;
  const fromMy = origin.get("from") === "my";
  if (current.kind === "my" ? !fromMy : course.kind !== "route" || current.courseId !== course.courseId) return;
  return { course, fromMy };
}

/** A row bookmark returns through the same route before restoring My.
 * Addresses without a row bookmark retain their direct return to the list. */
export function courseRouteEntry(location: { pathname: string; search: string; hash: string }, previous: RightPanel) {
  const { pathname, search, hash } = location;
  if (previous.kind !== "my") {
    return { entrySource: "home", entryReturnTo: pathname + search + hash } as const;
  }
  const route = rightPanelFromParams(new URLSearchParams(search));
  if (route.kind === "class-route" || (route.kind === "route" && route.myScroll !== undefined)) {
    return { entrySource: "my", entryReturnTo: pathname + search + hash } as const;
  }
  const params = rightPanelParams(new URLSearchParams(search), previous);
  return { entrySource: "my", entryReturnTo: pathname + "?" + params.toString() + hash } as const;
}
