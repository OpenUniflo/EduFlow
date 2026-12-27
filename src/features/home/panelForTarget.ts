import { applicationServices } from "@/app/services/applicationServices";
import type { AssistantObjectTarget } from "@/features/assistant/objectTarget";
import type { ActiveAssistantObject } from "@/features/assistant/activeObject";
import type { RightPanel } from "./rightPanel";

/**
 * One target → panel conversion for both the Home conversation and the
 * page-level floating Assistant. Adding an object kind or a panel kind changes
 * this module, not each host.
 */
export function panelForTarget(target: AssistantObjectTarget): RightPanel {
  if (target.kind === "route") {
    return {
      kind: "route",
      courseId: target.courseId,
      ...(target.chapterId ? { chapterId: target.chapterId } : {}),
      ...(target.nodeId ? { nodeId: target.nodeId } : {})
    };
  }
  if (target.kind === "practice") {
    const runtime = applicationServices.courseRepository.getCourse(target.courseId);
    const assignment = !target.revision || runtime?.revision===target.revision
      ? runtime?.assignments.find((item) => item.id === target.assignmentId) : undefined;
    return {
      kind: "practice",
      courseId: target.courseId,
      assignmentId: target.assignmentId,
      title: target.attemptId ? "历史提交" : assignment?.title ?? "实践任务",
      ...(target.revision ? {revision:target.revision}:{}),
      ...(target.resultId ? { resultId:target.resultId } : {}),
      ...(target.attemptId ? { attemptId: target.attemptId } : target.advice?{advice:target.advice}:{})
    };
  }
  if (target.kind === "material") {
    return {
      kind: "material",
      courseId: target.courseId,
      materialId: target.materialId,
      ...(target.revision ? { revision: target.revision } : {}),
      ...(target.segmentId ? { segmentId: target.segmentId } : {})
    };
  }
  if (target.kind === "knowledge") return { kind: "knowledge", nodeId: target.nodeId };
  if (target.kind === "records") return { kind: "records" };
  return { kind: "brief", messageId: target.messageId };
}

/** Keep the label, draft and assistant request on the edition shown by the
 * panel. A missing or changed task cannot be filled in by its successor. */
export function activePracticePanel(panel:Extract<RightPanel,{kind:"practice"}>, actionRunId?:string):ActiveAssistantObject {
  if(panel.attemptId)return { ...panel, title:"历史提交" };
  const runtime=applicationServices.courseRepository.getCourse(panel.courseId);
  const revision=panel.revision ?? panel.advice?.edition ?? runtime?.revision;
  const task=runtime?.revision===revision && runtime?.assignments.find(a=>a.id===panel.assignmentId);
  return { ...panel, title:task ? task.title : "实践任务", revision:task ? revision : undefined, actionRunId };
}
