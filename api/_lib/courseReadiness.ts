import { checkPracticeActionConflict } from "./practiceActionConflict.js";
import {requireDraftFormat} from "./courseDraftWrite.js";
import {classroomSubmissionLabel} from "../../src/features/course/classroom/labels.js";
import {buildCourseRelease} from "./courseRelease.js";
import { planCPreview } from "./planCPreview.js";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AssessmentWork } from "../../src/shared/learning/assessmentResources.js";
import { z } from "zod";
import { ApiError } from "./http.js";
import { createJsonGenerationClient } from "./llm.js";
import { dataOrThrow } from "./query.js";

export function courseEditConflict(message:string) {
  if (message==="reading_source_required") return new ApiError(409,"reading_source_required",
    "已有阅读记录无法关联原版。请保留已读资料、段落和课时后再发布。");
  const reason = message==="micro_active_grant"
    ? "班级或课程行动仍在使用这条小练习，无法归档。请保留原路径并单独添加补充内容。"
    : message==="micro_version_in_use" ? "该小练习已被使用，请创建新版以保留学习记录。"
    : "小练习修订或位置已变化，请核对并重新保存草稿。";
  return new ApiError(409,"micro_edit_conflict",reason);
}

export async function courseReadiness(client: SupabaseClient, courseId: string, draft: boolean, expectedRevision?: number, prepared?:Awaited<ReturnType<typeof buildCourseRelease>>,actor?:string) {
  let replacementRevision: number | undefined;
  let nodes: string[] | null = null;
  if (draft) {
    if(!actor) throw new ApiError(403,"course_edit_required","请登录后重新核对课程。");
    const saved = await client.from("course_authoring_drafts").select("revision,payload,author_user_id").eq("course_id", courseId).maybeSingle();
    if (saved.error) throw saved.error;
    if (saved.data && saved.data.author_user_id!==actor) throw new ApiError(404,"course_not_found","课程不存在或无权编辑。");
    if (expectedRevision !== undefined && saved.data?.revision !== expectedRevision)
      throw new ApiError(409,"authoring_draft_conflict","草稿已变化，请刷新后重新检查。");
    requireDraftFormat(saved.data?.payload);
    if (saved.data?.payload?.previewRuntime || saved.data?.payload?.state?.microPathsEdited === true) replacementRevision = saved.data.revision;
    const coverages = saved.data?.payload?.previewRuntime?.curriculumCoverages;
    if (Array.isArray(coverages)) nodes = [...new Set(coverages.map(item => String(item.nodeId)))];
    if (planCPreview() && nodes) {
      const course = await client.from("courses").select("course_type,class_scoped").eq("id",courseId).single();
      const row = dataOrThrow(course.data,course.error,"Course publication scope");
      if (row?.course_type === "standard" && !row.class_scoped) {
        prepared ??= await buildCourseRelease(client,actor,courseId,"public",saved.data!.revision);
      }
    }
  }
  type Item = {node_id:string; id:string|null; version:number|null; title:string; teaching:boolean; independent_check:boolean; work:AssessmentWork[]};
  const rows:Item[] = [];
  for (let offset=0; ; offset+=500) {
    const query = replacementRevision === undefined
      ? client.rpc("course_assessment_readiness",{p_course:courseId,p_nodes:nodes})
      : client.rpc("preview_owned_course_readiness",{p_course:courseId,p_revision:replacementRevision,
          p_actor:actor,...(prepared?.publicCopy?{p_copy:prepared.publicCopy}:{})});
    const result = await query.order("node_id").order("id").range(offset,offset+499);
    checkPracticeActionConflict(result.error);
    if(result.error?.code==="42501")throw new ApiError(404,"course_not_found","课程不存在或无权编辑。");
    if(result.error?.code==="40001")throw new ApiError(409,"copy_changed","副本、来源许可或受众已变更，请重新核对。");
    if (replacementRevision !== undefined && result.error?.code === "PT409")
      throw courseEditConflict(result.error.message);
    if (replacementRevision !== undefined && result.error?.code === "23503")
      throw new ApiError(409,"resources_in_use","这份草稿会替换已有证据或课程活动引用的资源，请保留原路径，通过资源审核补充新的活动。");
    const page = dataOrThrow(result.data as Item[]|null,result.error,"课程资源检查");
    rows.push(...page);
    if (page.length < 500) break;
  }
  const scope=prepared?.digest;
  const gaps = rows.filter(row => !row.teaching || (!row.independent_check && !row.work.length));
  const digest = createHash("sha256").update(JSON.stringify(scope ? [courseId,scope,rows] : [courseId,rows])).digest("hex");
  const completionTerms=prepared?.tasks.map(({id,title,completionCriterion})=>({id,title,completionCriterion}));
  const workflowDeliveries=prepared?.tasks.filter(task=>task.mode!=="instruction").map(task=>({
    id:task.id,title:task.title,submissionMode:task.submissionMode,minimumRuns:task.minimumRuns,
    cases:task.cases.map(({name})=>name),requirement:task.submissionMode?classroomSubmissionLabel(task):undefined,
  }));
  return {...(completionTerms?.length?{completionTerms}:{}),...(workflowDeliveries?.length?{workflowDeliveries}:{}),...(scope?{releaseReviewed:true}:{}),total:rows.length, gaps, digest, teaching:rows.filter(row => row.teaching).length,
    independentChecks:rows.filter(row => row.independent_check).length, works:rows.filter(row => row.work.length).length};
}

export function requireReviewedReadiness(report: {total:number; gaps:readonly unknown[]; digest:string;releaseReviewed?:boolean}, digest: unknown) {
  if (!report.total && !report.releaseReviewed) throw new ApiError(422,"course_standards_missing","请先确定课程目标与学习标准。");
  if ((report.gaps.length || report.releaseReviewed) && report.digest !== digest)
    throw new ApiError(409,"course_resource_gaps","课程资源尚未齐备，请查看最新缺口，补充资源或明确确认仅启用已有内容。");
}

const proposal = z.object({
  lesson:z.string().trim().min(5).max(1600),
  assessment:z.string().trim().min(5).max(1600),
  passCondition:z.string().trim().min(5).max(1200),
});
export async function suggestResourceRepair(client:SupabaseClient,courseId:string,draft:boolean,node:string,standard:string|null,actor:string) {
  const report=await courseReadiness(client,courseId,draft,undefined,undefined,actor);
  const gap=report.gaps.find(item=>item.node_id===node && item.id===standard);
  if(!gap) throw new ApiError(409,"gap_changed","该标准的覆盖情况已改变，请重新检查。");
  const context=await client.from("courses").select("title,description,target_outcome").eq("id",courseId).single();
  const answer=await createJsonGenerationClient().generateJson({stage:"coverage",schemaVersion:"1",promptVersion:"course-resource-repair-v1",temperature:0,maxTokens:3200,
    system:"根据真实课程和缺口，只为缺项给具体编辑建议。lesson 描述可独立实施的活动与输入材料；assessment 给出不泄露答案的新情境、可观察的操作和提交物；passCondition 给出可复核的分项合格条件。实践或创造标准必须以真实操作或作品评价，不可用记忆选择题替代。如缺标准先建议可观察标准。资料不包含真实资源时不要声称已发布。三项分别用一段简洁中文，总计不超过三百字，直接输出 JSON {lesson,assessment,passCondition}。",
    user:JSON.stringify({course:dataOrThrow(context.data,context.error,"课程信息"),gap})}).catch(()=>{throw new ApiError(502,"repair_provider_unavailable","模型未返回完整建议，草稿已保留，请重试。");});
  const parsed=proposal.safeParse(answer.value);
  if(!parsed.success) throw new ApiError(502,"repair_suggestion_invalid","建议缺少活动或检查依据，请重试。");
  return parsed.data;
}
