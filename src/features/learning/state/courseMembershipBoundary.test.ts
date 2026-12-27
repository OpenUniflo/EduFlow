import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

function migration(suffix: string) {
  const files = readdirSync(join(process.cwd(), "supabase/migrations")).filter(name => name.endsWith("_" + suffix + ".sql"));
  expect(files).toHaveLength(1);
  return source("supabase/migrations/" + files[0]);
}

describe("Course-scoped learner action membership", () => {
  it("allows Knowledge state mutation only through a validated real Material action", () => {
    const learning = source("api/_handlers/learning.ts");
    expect(learning).not.toContain('body.action === "start-knowledge"');
    expect(learning).toContain('body.action === "start-material"');
    expect(learning).toContain("writeCourseMembership(client, user.id, body.courseId");
    expect(learning).toContain('operation: "open", materialId: body.materialId, nodeId: body.nodeId');
    const activity = migration("protect_edition_material_reading");
    expect(activity).toContain("from public.material_knowledge_coverages");
    expect(activity).toContain("jsonb_to_recordset(p_original->'material_knowledge_coverages')");
    expect(activity).toContain("from private.reading_segments(p_course,p_material,source)");
    expect(activity).toContain("bool_or(node=p_node and (p_segment is null or segment=p_segment))");
    expect(activity).toContain("p_operation='open' and at_node is not true");
  });
  it("activates Course Micro including a Global fallback used in explicit Course context", () => {
    const micro = source("api/_handlers/micro.ts");
    expect(micro).toContain("if (body.contextCourseId)");
    expect(micro).toContain("requireCourseKnowledge(client, body.contextCourseId, text(path, \"knowledge_id\"))");
    expect(micro).toContain('rpc("start_micro_for_route_v2"');
    const migration = source("supabase/migrations/20261002061940_personal_course_route_versions_v2.sql");
    expect(migration).toContain("insert into user_course_states(user_id,course_id,is_active,updated_at)");
    expect(migration).toContain("assert_personal_route_micro_v2(p_user_id,effective_course,p.knowledge_id,p_expected_version_id,p_route_node_ids)");
    expect(micro).toContain("if (pathCourseId && pathCourseId !== body.contextCourseId)");
  });
  it("activates Course Material progress and Assignment start while deactivation remains non-destructive", () => {
    const progress = source("api/_handlers/progress.ts");
    const learning = source("api/_handlers/learning.ts");
    expect(progress).toContain('operation: "read", revision, activityVersion: input.data.activityVersion');
    expect(progress).toContain("lessonId: recentLessonId, viewed: update.viewedSegmentIds");
    expect(progress).toContain('operation: body.action === "activate-course" ? "join" : "leave"');
    const membership = source("api/_lib/courseMembership.ts");
    expect(membership).not.toMatch(/\.delete\(/);
    expect(progress).not.toMatch(/deactivate-course[\s\S]{0,500}\.delete\(/);
    expect(membership).toContain('rpc("record_course_activity"');
    const activity = migration("protect_edition_material_reading");
    expect(activity).toContain("update public.user_course_states set is_active=false");
    expect(activity).not.toMatch(/delete from public\.user_(course|material|assignment)_states/i);
    expect(learning).toContain("executePractice(client");
    expect(source("api/_lib/practiceCommand.ts")).toContain("await startPractice(");
    const practice = migration("atomic_practice_activation");
    expect(practice).toContain("insert into public.user_course_states(user_id,course_id,is_active,updated_at)");
    expect(practice).toContain("perform public.start_assignment_learning_state(p_actor,p_course,p_task)");
  });
});
