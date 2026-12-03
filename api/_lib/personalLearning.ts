
import { assignmentReviewCriteria, type AssignmentFeedback } from "../../src/shared/learning/assignmentAttempt.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasUnmetHardPrerequisite, satisfiesTeachingPrerequisite } from "../../src/shared/learning/teachingPrerequisites.js";
import { configuredPolicies, rankPersonalLearning } from "./personalLearningPolicy.js";
import { type PersonalLearningActivity, type PersonalLearningPlan, type PersonalLearningEvidence } from "../../src/shared/learning/personalLearning.js";
import type { readLearningData } from "./learningData.js";
import { fetchNavigationRowsByChunks } from "./rowChunks.js";
import { allRows } from "./query.js";

type Row = Record<string, unknown>;
type CourseRoute = Awaited<ReturnType<typeof import("./personalCourseRoute.js").readPersonalCourseRoute>>;

function groupRows(rows: readonly Row[], keyOf: (row: Row) => unknown) {
  const groups = new Map<unknown, Row[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

export async function readPersonalLearning(client: SupabaseClient, server: SupabaseClient, userId: string, courseId: string, personal: CourseRoute, learning: Awaited<ReturnType<typeof readLearningData>>, completedPaths: ReadonlySet<string>, focusAssignment?:string): Promise<PersonalLearningPlan[]> {
  const courseResult = await client.from("courses").select("id,title,course_type,source_course_id,owner_user_id").eq("id",courseId).single();
  if (courseResult.error) throw courseResult.error;
  const referenceIds = courseResult.data.course_type === "personal" && courseResult.data.owner_user_id === userId
    ? await allRows(client.from("personal_course_micro_references").select("id,resource_course").eq("owner_user_id",userId).eq("course_id",courseId).order("id"), "Referenced activities") : [];
  const source = referenceIds.length ? courseResult.data.source_course_id as string : undefined;
  const courseIds = source ? [courseId,source] : [courseId];
  const resourceCourses=[...new Set([...courseIds,...referenceIds.map(row=>String(row.resource_course))])];
  const visibleReferences = new Set(referenceIds.map(row => row.id));
  const configured = await allRows(server.from("personal_learning_goal_criteria").select("*").eq("course_id", courseId).order("position").order("criterion_id"), "Personal goal criteria");


  const [assessed,proofRows,assignments, activityRows, availablePaths, attempts, results, workRows] = await Promise.all([
    allRows(client.from("assignment_coverages").select("assignment_id,node_id,role,required").eq("course_id",courseId).order("id"),"Assessed standards"),
    allRows(client.from("work_standard_proofs").select("result_id,criterion_id,criterion_version,evidence_location,recorded_at,proof_scope").order("result_id").order("criterion_id"),"My independently reviewed standards"),
    allRows(client.from("course_assignments").select("id,title,acceptance_criteria").eq("course_id", courseId).order("id"), "Personal goal assignments"),
    allRows(server.from("course_criterion_activities").select("*").in("course_id", resourceCourses).order("position").order("path_id"), "Personal goal activities"),
    allRows(client.from("micro_learning_paths").select("id,course_id,knowledge_id,title,description,revision").in("course_id", resourceCourses).eq("mode", "learn").eq("status", "published").order("id"), "Personal goal paths"),
    allRows(client.from("learning_attempts").select("id,course_id,assignment_id,attempt_number").eq("user_id", userId).is("withdrawn_at", null).order("id"), "Personal goal attempts"),
    allRows(client.from("performance_results").select("id,course_id,attempt_id,version,outcome,feedback,evaluated_at").eq("user_id", userId).order("version", { ascending: false }).order("id"), "Personal goal results"),
    allRows(server.from("course_work_criterion_resources").select("node_id,criterion_id,criterion_version,assignment_id,title,rubric_text,position").eq("course_id",courseId).order("assignment_id").order("position").order("criterion_id"), "Course work resources"),
  ]);
  const visibleAssignments = new Set(assignments.map(row => row.id));
  const paths = availablePaths.filter(path => path.course_id === courseId || visibleReferences.has(path.id));
  const steps = await fetchNavigationRowsByChunks(paths.map(path => String(path.id)), ids =>
    client.from("micro_steps").select("id,kind,interaction,unit:micro_units!inner(path_id)")
      .in("unit.path_id",ids).order("id"), "Goal activity steps");
  const stepPath = (step: Row) => (step.unit as {path_id:string}).path_id;
  const mapping = await fetchNavigationRowsByChunks(steps.map(s => String(s.id)), ids =>
    client.from("micro_step_criteria").select("purpose,step_id,criterion_id,criterion_version").in("step_id",ids)
      .order("step_id").order("criterion_id").order("criterion_version"), "Goal activity standards");
  const stepsByPath = groupRows(steps, stepPath);
  const pathsByKnowledge = groupRows(paths, path => path.knowledge_id);
  const mappingsByCriterion = groupRows(mapping, link => link.criterion_id);
  const activitiesByCriterion = groupRows(activityRows, activity => activity.criterion_id);
  const latestResult = new Map<unknown, Row>();
  for (const row of results) if (!latestResult.has(row.attempt_id)) latestResult.set(row.attempt_id, row);
  const acquired = new Set(personal.states.filter((row) => satisfiesTeachingPrerequisite(String(row.status))).map((row) => String(row.node_id)));
  const routeIds = new Set([...personal.route.orderedNodeIds,...(personal.evidenceExcluded ?? [])]);
  const goals = assignments.flatMap((assignment) => {
    const rubric: unknown[] = Array.isArray(assignment.acceptance_criteria) ? assignment.acceptance_criteria : [];
    const rules = configured.filter(row => row.assignment_id === assignment.id && rubric.includes(row.rubric_text) &&
      learning.criteria.some(c => c.id === row.criterion_id && c.version === row.criterion_version));
    const taskCoverage = assessed.filter(row => row.assignment_id === assignment.id);
    const mandatory = taskCoverage.filter(row => row.required === true && row.role === "assess");
    const covered = new Set((mandatory.length ? mandatory : taskCoverage).map(row => row.node_id));
    const preparation = rules.length === rubric.length && rules.length > 0 ? [] : learning.criteria.filter(c => c.required && c.fromRevision && covered.has(c.knowledgeId) && !rules.some(row => row.criterion_id===c.id))
      .map(c => ({criterion_id:c.id,criterion_version:c.version}));
    if (!rules.length && !preparation.length) return [];
    return [{ assignmentId: String(assignment.id), title: rules.length === rubric.length ? String(assignment.title) : String(assignment.title) + (mandatory.length ? " · 关联知识准备" : " · 相关知识练习"), rules:[...rules,...preparation] }];
  });
  const standards = learning.criteria.filter(item => routeIds.has(item.knowledgeId) && (item.required || mapping.some(link => link.criterion_id === item.id && link.criterion_version === item.version && link.purpose === "evidence" && paths.some(path => path.knowledge_id === item.knowledgeId && steps.some(step => step.id === link.step_id && stepPath(step) === path.id)))));
  const order = new Map(personal.route.orderedNodeIds.map((id,index) => [id,index]));
  standards.sort((a,b) => (order.get(a.knowledgeId) ?? 0) - (order.get(b.knowledgeId) ?? 0) || a.displayOrder-b.displayOrder || a.id.localeCompare(b.id));
  const courseRules: Row[] = standards.map(item => ({ criterion_id: item.id, criterion_version: item.version }));
  const targets = [...(courseRules.length ? [{ assignmentId: undefined, title: String(courseResult.data.title) + " · 已关联的学习标准", rules: courseRules }] : []), ...goals];
  const plans = targets.flatMap(({ assignmentId, title, rules }) => {
    const criteria = rules.flatMap((row) => {
      const criterion = learning.criteria.find((item) => item.id === row.criterion_id && item.version === row.criterion_version);
      if (!criterion || !routeIds.has(criterion.knowledgeId)) return [];
      const blocked = Boolean(personal.evidenceExcluded?.includes(criterion.knowledgeId) || hasUnmetHardPrerequisite(criterion.knowledgeId, acquired, personal.route.prerequisiteEdges));
      const relevantPaths = pathsByKnowledge.get(criterion.knowledgeId) ?? [];
      const links = (mappingsByCriterion.get(criterion.id) ?? []).filter(link => link.criterion_version === criterion.version);
      const activities: PersonalLearningActivity[] = (activitiesByCriterion.get(criterion.id) ?? []).flatMap((activity) => {
        if (activity.criterion_version !== criterion.version) return [];
        const path = relevantPaths.find((item) => item.id === activity.path_id && item.revision === activity.path_revision);
        if (!path) return [];
        const purpose = activity.purpose as PersonalLearningActivity["purpose"];
        if (purpose === "check") {
          const pathSteps = stepsByPath.get(path.id) ?? [];
          if (pathSteps.length !== 1 || pathSteps[0].kind !== "check" || !pathSteps[0].interaction ||
            !links.some(link => link.purpose === "evidence" && link.step_id === pathSteps[0].id)) return [];
        }
        return [{ pathId: String(path.id), revision: Number(path.revision), title: String(path.title), purpose }];
      });
      for (const path of relevantPaths) {
        if (activities.some(item => item.pathId === path.id)) continue;
        const linkedSteps = stepsByPath.get(path.id) ?? [];
        const mapped = links.filter(link => linkedSteps.some(step => step.id === link.step_id));
        const check = linkedSteps.length === 1 && linkedSteps[0].kind === "check" && linkedSteps[0].interaction && mapped.some(link => link.purpose === "evidence");
        if (check || mapped.some(link => link.purpose === "instruction")) activities.push({
          pathId: String(path.id), revision: Number(path.revision), title: String(path.title), purpose: check ? "check" : "guided"
        });
      }
      if (!activities.some(a => a.purpose !== "check")) {
        for (const path of relevantPaths.filter(path => !activities.some(a => a.pathId === path.id))) {
          const pathSteps = stepsByPath.get(path.id) ?? [];
          if (pathSteps.length < 2 || !pathSteps.some(s => s.kind !== "check") || activityRows.some(a => a.path_id === path.id)) continue;
          activities.push({pathId:String(path.id),revision:Number(path.revision),title:String(path.title),purpose:"study",alignment:"knowledge"});
        }
      }
      const evidence: PersonalLearningEvidence[] = attempts.flatMap((attempt) => {
        const result = latestResult.get(attempt.id);
        if (!result || result.outcome === "pending") return [];
        const direct = proofRows.find(item => item.result_id===result.id && item.criterion_id===criterion.id && item.criterion_version===criterion.version);
        if (direct && (result.course_id === courseId || (direct.proof_scope === "portfolio" && (criterion.fromRevision || courseIds.includes(String(result.course_id)))))) return [{kind:"work", source:{courseId:String(result.course_id),assignmentId:String(attempt.assignment_id),attemptId:String(attempt.id),resultVersion:Number(result.version)}, id:String(result.id), at:String(direct.recorded_at),passed:true,explanation:String(direct.evidence_location)}];
        if (!courseIds.includes(String(result.course_id))) return [];
        const feedback = result.feedback as { criterionReview?: Row[] } | null;
        const judgment = feedback?.criterionReview?.find((item) => item.criterionId === criterion.id &&
          item.version === criterion.version && typeof item.passed === "boolean");
        return judgment ? [{ kind: "work", source:{courseId:String(result.course_id),assignmentId:String(attempt.assignment_id),attemptId:String(attempt.id),resultVersion:Number(result.version)}, id: String(result.id), at: String(result.evaluated_at), passed: Boolean(judgment.passed), explanation: String(judgment.evidence) }] : [];
      });
      for (const attempt of learning.attempts) {
        if (!courseIds.includes(String(attempt.course_id)) || (attempt.outcome !== "correct" && attempt.outcome !== "incorrect")) continue;
        if (!activities.some((activity) => activity.purpose === "check" && activity.pathId === attempt.path_id && activity.revision === attempt.path_revision)) continue;
        const refs = attempt.criterion_refs as Array<{ criterionId: string; version: number }>;
        if (!refs.some((ref) => ref.criterionId === criterion.id && ref.version === criterion.version)) continue;
        const passed = attempt.outcome === "correct";
        evidence.push({ kind: "check", id: String(attempt.id), at: String(attempt.occurred_at), passed, explanation: passed ? "已独立通过" : "上次检查尚未通过" });
      }
      const practiceResults = learning.attempts.filter(attempt => courseIds.includes(String(attempt.course_id)) &&
        (attempt.outcome === "correct" || attempt.outcome === "incorrect") && activities.some(activity =>
          activity.purpose !== "check" && activity.alignment !== "knowledge" && activity.pathId === attempt.path_id && activity.revision === attempt.path_revision));
      const resourceCoverage = {
        learning: activities.some(activity => activity.purpose !== "check" && activity.alignment !== "knowledge"),
        independentCheck: activities.some(activity => activity.purpose === "check"),
        work: workRows.filter(item => item.node_id === criterion.knowledgeId && item.criterion_id === criterion.id
          && item.criterion_version === criterion.version && visibleAssignments.has(item.assignment_id))
          .map(item => ({assignmentId:String(item.assignment_id), title:String(item.title), position:Number(item.position), rubric:String(item.rubric_text)})),
      };
      const practiceNeedsSupport = practiceResults[practiceResults.length - 1]?.outcome === "incorrect";
      return [{ criterionId: criterion.id, version: criterion.version, practiceNeedsSupport, resourceCoverage, nodeId: criterion.knowledgeId, title: criterion.title, blocked, activities: blocked ? [] : activities.filter(a => a.purpose === "check" || !completedPaths.has(a.pathId)), evidence }];
    });
    return criteria.length === rules.length ? [{ courseId, assignmentId, title, criteria }] : [];
  });
  const policies = configuredPolicies();
  const focus = plans.find(plan => plan.assignmentId === focusAssignment) ?? plans.find(plan => !plan.assignmentId);
  // Unshown goals need eligibility for the selector. Only a visible goal needs external inference.
  const latestAttempts = new Map<string, Row>();
  for (const attempt of attempts) {
    if (attempt.course_id !== courseId) continue;
    const id = String(attempt.assignment_id);
    if (Number(attempt.attempt_number) > Number(latestAttempts.get(id)?.attempt_number ?? 0)) latestAttempts.set(id, attempt);
  }
  const reviews = [...latestAttempts].flatMap(([assignmentId, attempt]) => {
    const result = latestResult.get(attempt.id);
    if (!result || result.outcome === "pending") return [];
    const criteria = assignmentReviewCriteria(result.feedback as AssignmentFeedback | undefined);
    const assignment = assignments.find(item => item.id === assignmentId);
    if (!assignment || !criteria.length) return [];
    const needsRevision = criteria.filter(item => !item.passed).map(({criterion, reason}) => ({criterion, reason}));
    return [{ at: String(result.evaluated_at), review: { assignmentId, attemptId: String(attempt.id), title: String(assignment.title),
      passed: criteria.length - needsRevision.length, total: criteria.length, needsRevision } }];
  }).sort((a,b) => b.at.localeCompare(a.at) || b.review.attemptId.localeCompare(a.review.attemptId));
  return Promise.all(plans.map(async goal => {
    const ranked = await rankPersonalLearning(goal, !focus || goal === focus ? policies : {});
    const entry = reviews.find(item => !goal.assignmentId || item.review.assignmentId === goal.assignmentId);
    return entry ? { ...ranked, recentReview: entry.review } : ranked;
  }));
}
