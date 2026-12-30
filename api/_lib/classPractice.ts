import {sortAssignments} from "../../src/features/material/materialOrdering.js";
import {isDeepStrictEqual} from "node:util";
import { linkedWorkSchema } from "../../src/features/course/practice/linkedAnswer.js";
import {reviewText,validClassCriteria} from "../../src/shared/learning/reviewDecision.js";
import {releaseMaterials} from "../../src/features/course/classroom/releaseMaterials.js";
import { practiceSettings } from "../../src/features/course/classroom/practiceSettings.js";
import { requireSafeSubmission } from "./submissionPrivacy.js";
import { z } from "zod";
import { ApiError } from "./http.js";
import type { PracticeTask, TaskExclusion } from "../../src/features/course/classroom/model.js";
import type { CourseRuntimeData } from "../../src/features/course/runtime/courseRuntime.js";
import type { CourseAuthoringDraftState } from "../../src/features/course/authoring/courseAuthoringDraft.js";

export function buildClassTasks(
  runtime: CourseRuntimeData,
  titles: Map<string, string>,
  materialVersions:Record<string,number>={},
  placementPoints: ReadonlySet<string> = new Set(),
  allowGeneral = false,
  publicTemplate = false,
) {
  const tasks: PracticeTask[] = [];
  const excluded: TaskExclusion[] = [];
  for (const a of sortAssignments(runtime.assignments)) {
    const ids = [...new Set(runtime.assignmentCoverages.filter(c => c.assignmentId === a.id).map(c => c.nodeId))];
    const position = a.pointPlacement;
    const point = position?.nodeId;
    const exclude = (field: TaskExclusion["field"], reason: string) => excluded.push({
      id:a.id,title:reviewText(a.title)?a.title:a.id,node:ids[0] || point || "",field,reason,
    });
    if (position && (ids.length || !point || !placementPoints.has(point) || !titles.has(point)
      || typeof position.required !== "boolean" || !runtime.curriculumCoverages.some(c => c.nodeId === point))) {
      exclude("knowledge", "请核对实践所在的课程学习点"); continue;
    }
    if (!ids.length && !point) { exclude("knowledge", "尚未安排到学习点"); continue; }
    if (!ids.every(id => titles.has(id) && runtime.curriculumCoverages.some(c => c.nodeId === id))) {
      exclude("knowledge", "关联学习点尚未进入课程"); continue;
    }
    const general = allowGeneral && a.mode === "instruction";
    if (!general && a.mode !== "workflow") { exclude("type", "一般实践保存在课程中，本轮班级作业仅接收工作流实践"); continue; }
    if (!reviewText(a.title)) { exclude("title", "缺少任务名称"); continue; }
    if (!reviewText(a.description)) { exclude("description", "缺少任务说明"); continue; }
    if (!Array.isArray(a.requirements) || !a.requirements.every(t=>typeof t==="string")) {
      exclude("description","请核对任务说明和操作要求");continue;
    }
    if (!reviewText(a.expectedOutput)) { exclude("output", "缺少预期产出"); continue; }
    if (!validClassCriteria(a.acceptanceCriteria)) { exclude("criteria", "缺少有效的任务要求"); continue; }
    const compiled=practiceSettings(allowGeneral ? a : {...a,outputContract:undefined},{publicTemplate});
    if (!compiled.valid) { exclude(compiled.field, compiled.reason); continue; }
    tasks.push({
      ...compiled.settings,
      ...(compiled.outputContract ? {outputContract:compiled.outputContract} : {}),
      id: a.id,
      ...(a.completionCriterion!==undefined?{completionCriterion:a.completionCriterion}:{}),
      courseId: runtime.course.id,
      courseTitle: runtime.course.title,
      title: a.title,
      description: a.description,
      requirements: a.requirements,
      acceptanceCriteria: a.acceptanceCriteria,
      expectedOutput: a.expectedOutput,
      ...(general ? {mode:"instruction" as const} : {}),
      workflowTemplateId: general ? "" : a.workflowTemplateId || "contract-"+a.id,
      ...(point ? {practicePointId:point} : {}),
      knowledge: ids.map((id) => ({ id, title: titles.get(id)! })),
      materials: releaseMaterials(runtime,point?[point]:ids,materialVersions)
        .map(({title,version,content})=>({title,version,content})),
      prerequisites: runtime.assignmentDependencies
        .filter((d) => d.targetAssignmentId === a.id && d.strength === "hard")
        .map((d) => d.sourceAssignmentId),
    });
  }
  return { tasks, excluded };
}
export type SavedCourseDraft = {
  platformPointVersion?:number;
  state: CourseAuthoringDraftState;
  previewRuntime: CourseRuntimeData;
};

// Historical receipts can contain up to twelve individually addressable runs.
export const maxClassSubmissionRuns = 12;

const answerSchema = z.strictObject({
  version:z.literal(2),
  response:z.strictObject({
    kind:z.literal("answer"),
    linkedWork:linkedWorkSchema.optional(),
    text:z.string().trim().min(1).max(12000).refine(text => !text.includes("\0")),
  }),
});

export function readAnswerArtifact(raw:unknown) {
  const result = answerSchema.safeParse(raw);
  if (!result.success) throw new ApiError(422,"invalid_answer","请提交 1 至 12000 字的文字或链接。");
  if(result.data.response.linkedWork && !isDeepStrictEqual((raw as typeof result.data).response.linkedWork,result.data.response.linkedWork))
    throw new ApiError(422,"invalid_linked_work","请检查关联作品的定义和版本。");
  const {text} = result.data.response;
  requireSafeSubmission(result.data);
  for (const match of text.matchAll(/(?:^链接：[ \t]*(\S*)|\b(https?:\/\/\S+))/gim)) {
    try {
      const url = new URL(match[1] ?? match[2]);
      if (!["http:","https:"].includes(url.protocol) || url.username || url.password) throw Error();
    } catch {
      throw new ApiError(422,"invalid_answer_url","请使用不含账号和密码的 HTTP 或 HTTPS 链接。");
    }
  }
  return result.data;
}
