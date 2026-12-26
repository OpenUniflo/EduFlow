import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createServerSupabase, createUserSupabase } from "../_lib/supabase.js";
import { ApiError, handleApi, json, methodNotAllowed } from "../_lib/http.js";
import { dataOrThrow } from "../_lib/query.js";
import { requirePublishedCourse } from "../_lib/courseMembership.js";
import { resolveRecommendationPolicy } from "../_lib/recommendation.js";
import { inspectChapter, inspectNavigation, readNavigationDecision } from "../_lib/navigationDecision.js";

type Row = Record<string, unknown>;

export { fetchAllNavigationRows, fetchNavigationRowsByChunks } from "../_lib/navigationDecision.js";

export default handleApi(async (request: VercelRequest, response: VercelResponse) => {
  if (request.method !== "GET" && request.method !== "POST") return methodNotAllowed(response, ["GET", "POST"]);
  const { client, user } = await createUserSupabase(request);
  const courseId = typeof request.query.courseId === "string" ? request.query.courseId : "";
  const chooseFocus = request.body?.action === "choose-learning-focus";
  if (request.method === "POST" && (chooseFocus || request.body?.action === "personal-learning-event")) {
    const { decisionId, eventId, eventType, pathId } = request.body;
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    if (typeof decisionId !== "string" || !uuid.test(decisionId) || (!chooseFocus && (typeof eventId !== "string" || !uuid.test(eventId) ||
      (eventType !== "shown" && eventType !== "opened") || (eventType === "opened" && typeof pathId !== "string")))) {
      throw new ApiError(400, "invalid_personal_learning_event", "Invalid learning interaction");
    }
    const server = createServerSupabase();
    const decision = await server.from("navigation_decisions").select("course_id,personal_learning,selected_action").eq("id", decisionId).eq("user_id", user.id).maybeSingle();
    const saved = dataOrThrow(decision.data, decision.error, "Personal learning decision");
    const plans = saved?.personal_learning as import("../../src/shared/learning/personalLearning.js").PersonalLearningPlan[] | null;
    const scoped = Object.prototype.hasOwnProperty.call(request.body,"goalAssignmentId");
    const target = request.body.goalAssignmentId;
    const offered = scoped ? plans?.filter(plan => (plan.assignmentId ?? null) === target) : plans;
    const {surface,exposureId,parentChoiceId} = request.body;
    if (surface !== undefined && (!["personal_route","alternative_list","posttest","next_step"].includes(surface) ||
      eventType === "opened" && (typeof exposureId !== "string" || !uuid.test(exposureId)) ||
      parentChoiceId !== undefined && (typeof parentChoiceId !== "string" || !uuid.test(parentChoiceId)))) {
      throw new ApiError(400,"invalid_activity_offer","Invalid learning offer");
    }
    const next = saved?.selected_action as {kind?:string;resourceId?:string} | null;
    const navigationOffer = !chooseFocus && surface === "next_step" && next?.kind === "micro" &&
      (eventType === "shown" || next.resourceId === pathId);
    if (!navigationOffer && (!offered?.length || (eventType === "opened" && !offered.some(plan => plan.current?.activities.some(activity => activity.pathId === pathId))))) {
      throw new ApiError(404, "personal_learning_option_unavailable", "This learning activity is unavailable for the decision");
    }
    if (chooseFocus) {
      if (!saved || !scoped) throw new ApiError(400, "missing_scope", "请选择课程或作业范围");
      const write = await server.from("personal_learning_focus").upsert({
        user_id: user.id, course_id: saved.course_id, assignment_id: target
      }, { onConflict: "user_id,course_id" });
      dataOrThrow(write.data, write.error, "Choose learning focus");
      json(response, 200, await readNavigationDecision(client,user.id,saved.course_id));
      return;
    }
    const current = offered?.find(plan => plan.current?.activities.some(activity => activity.pathId === pathId))?.current;
    const choice = current?.activities.find(activity => activity.pathId === pathId);
    const selectionSource = eventType !== "opened" || !scoped ? null : current?.recommended?.pathId === pathId
      ? "recommended" : choice?.purpose === "check" ? "direct_check" : "alternative";
    const result = await server.from("personal_learning_interactions").upsert({
      ...(surface ? {surface,exposure_id:exposureId ?? null,parent_choice_id:parentChoiceId ?? null} : {}),
      scoped, goal_assignment_id: scoped ? target : null, selection_source: selectionSource,
      user_id: user.id, event_id: eventId, decision_id: decisionId, event_type: eventType, path_id: eventType === "opened" ? pathId : null,
    }, { onConflict: "user_id,event_id", ignoreDuplicates: true });
    if (result.error?.code === "42501") throw new ApiError(409,"activity_offer_changed","请重新打开学习路线或活动。");
    dataOrThrow(result.data, result.error, "Personal learning interaction");
    if (surface) {
      const read = await server.from("personal_learning_interactions").select("decision_id,event_type,path_id,exposure_id,parent_choice_id,surface,goal_assignment_id")
        .eq("user_id",user.id).eq("event_id",eventId).single();
      const existing=dataOrThrow(read.data,read.error,"Saved activity offer");
      if (existing?.decision_id !== decisionId || existing.event_type !== eventType || existing.path_id !== (pathId ?? null) ||
        existing.exposure_id !== (exposureId ?? null) || existing.parent_choice_id !== (parentChoiceId ?? null) ||
        existing.surface !== surface || existing.goal_assignment_id !== (target ?? null)) throw new ApiError(409,"event_identity_conflict","该事件已关联另一项活动。");
    }
    json(response, 200, { recorded: true });
    return;
  }
  if (!courseId) throw new ApiError(400, "course_id_required", "courseId is required");
  if (request.method === "POST") {
    await requirePublishedCourse(client, courseId);
    const server = createServerSupabase();
    const profileResult = await server.from("profiles").select("role").eq("id", user.id).single();
    const profile = dataOrThrow(profileResult.data as Row | null, profileResult.error, "Policy administrator lookup");
    if (profile?.role !== "admin") throw new ApiError(403, "forbidden", "Administrator role required");
    const key = request.body?.policyKey;
    if (key !== "fixed" && key !== "rule_v1") throw new ApiError(400, "unsupported_policy", "Supported policies: fixed, rule_v1");
    const result = await server.from("course_recommendation_policies").upsert({ course_id: courseId, policy_key: key, updated_by: user.id, updated_at: new Date().toISOString() });
    dataOrThrow(result.data, result.error, "Recommendation policy configuration");
    const policy = resolveRecommendationPolicy(key);
    json(response, 200, { policyKey: policy.key, policyVersion: policy.version });
    return;
  }

  if(request.query.view==="summary" && request.query.chapterId!==undefined){
    const chapterId=typeof request.query.chapterId==="string"?request.query.chapterId:"";
    const chapter=chapterId && await inspectChapter(client,user.id,courseId,chapterId);
    if(!chapter)throw new ApiError(404,"chapter_unavailable","当前无法访问这一章。");
    json(response,200,chapter);
    return;
  }
  json(response, 200, request.query.view==="summary"
    ? await inspectNavigation(client, user.id, courseId)
    : await readNavigationDecision(client, user.id, courseId));
});
