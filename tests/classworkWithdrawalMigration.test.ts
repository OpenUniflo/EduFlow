import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../supabase/migrations/20261210090000_classwork_submission_withdrawal.sql", import.meta.url),
  "utf8",
);

describe("classwork submission withdrawal migration", () => {
  it("marks submissions without deleting their result or run history", () => {
    expect(migration).toMatch(/add column if not exists withdrawn_at timestamptz/);
    expect(migration).toMatch(/add column if not exists withdrawn_by uuid references auth\.users\(id\) on delete set null/);
    expect(migration).toMatch(/add column if not exists withdrawal_source text/);
    expect(migration).toMatch(/withdrawal_source in \('panel','assistant'\)/);
    expect(migration).toMatch(/set withdrawn_at=now\(\),withdrawn_by=p_actor,withdrawal_source=p_source/);
    expect(migration).not.toMatch(/delete\s+from\s+public\.class_task_submissions/i);
    expect(migration).not.toMatch(/delete\s+from\s+public\.class_task_submissions\s+where/i);
  });

  it("makes active state, prerequisites, pending review and navigation ignore withdrawn rows", () => {
    expect(migration).toMatch(/where delivery_id=any\(p_deliveries\) and withdrawn_at is null/);
    expect(migration).toMatch(/where s\.delivery_id=d\.id and s\.withdrawn_at is null/);
    expect(migration).toMatch(/select s\.status into restored from public\.class_task_submissions s\s+where s\.delivery_id=delivery\.id and s\.withdrawn_at is null/);
    expect(migration).toMatch(/restored_status:=coalesce\(restored,'started'\)/);
  });

  it("serializes withdrawal with submit and lets a new submission follow a withdrawn one", () => {
    expect(migration).toMatch(/where d\.id=p_delivery and d\.student_id=p_actor and d\.release_id=p_release and d\.started_at is not null[\s\S]*?for update/);
    expect(migration).toMatch(/where delivery_id=p_delivery and request_id=p_request and runs=p_runs and withdrawn_at is null/);
    expect(migration).toMatch(/select \* into previous from public\.class_task_submissions where delivery_id=p_delivery and withdrawn_at is null order by created_at desc,id desc limit 1/);
    expect(migration).toMatch(/if found and previous\.status <> 'needs_revision' then raise serialization_failure/);
    expect(migration).toMatch(/insert into public\.class_task_submissions\(delivery_id,request_id,runs,metrics\)/);
  });

  it("revalidates learner, delivery and membership and makes repeat withdrawal a no-op", () => {
    for (const pattern of [
      /select s\.\* into submission from public\.class_task_submissions s\s+where s\.id=p_submission for update/,
      /where d\.id=submission\.delivery_id and d\.student_id=p_actor for update/,
      /where m\.class_id=release_row\.class_id and m\.student_id=p_actor/,
      /if submission\.withdrawn_at is not null then[\s\S]*?already_withdrawn:=true/,
    ]) expect(migration).toMatch(pattern);
    expect(migration).toMatch(/revoke all on function public\.withdraw_class_submission\(uuid,uuid,text\) from public,anon,authenticated/);
    expect(migration).toMatch(/grant execute on function public\.withdraw_class_submission\(uuid,uuid,text\) to service_role/);
  });

  it("locks review against withdrawal and rejects a late teacher result", () => {
    expect(migration).toMatch(/where s\.id=p_submission and c\.teacher_id=p_actor\s+for update of s/);
    expect(migration).toMatch(/if submission\.withdrawn_at is not null then\s+raise exception 'class_submission_withdrawn' using errcode='23514'/);
    expect(migration).toMatch(/if submission\.status <> 'submitted' then\s+raise exception 'class_submission_already_reviewed'/);
    expect(migration).toMatch(/revoke all on function public\.review_class_submission\(uuid,uuid,text,text\) from public,anon,authenticated/);
    expect(migration).toMatch(/grant execute on function public\.review_class_submission\(uuid,uuid,text,text\) to service_role/);
  });
});
