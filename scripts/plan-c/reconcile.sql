-- Post-upgrade, read only. Compare the single JSON result on each side of
-- restore/replay. No names, learner identifiers, raw submissions or answers.
with class_history as (
  select s.id,d.student_id,r.class_id,r.course_id,r.draft_revision,d.round_id,r.task_id,s.status,
    s.withdrawn_at is not null withdrawn, v.id is not null visible,
    s.artifact is null legacy,
    s.artifact is not null and s.artifact_digest is distinct from
      encode(sha256(convert_to(s.artifact::text,'UTF8')),'hex') invalid_digest,
    r.id is null or r.round_id is distinct from d.round_id invalid_delivery,
    s.status in ('accepted','needs_revision') and l.submission_id is null unattributed
  from public.class_task_submissions s
  left join public.class_task_deliveries d on d.id=s.delivery_id
  left join public.visible_class_deliveries v on v.id=d.id
  left join public.class_task_releases r on r.id=d.release_id
  left join private.class_review_log l on l.submission_id=s.id
), receipt_groups as (
  select class_id,course_id,draft_revision,round_id,task_id,status,withdrawn,visible,count(*) total
  from class_history group by 1,2,3,4,5,6,7,8
), results as (
  select r.id,a.id is null or (a.course_id,a.assignment_id,a.user_id)
    is distinct from (r.course_id,r.assignment_id,r.user_id) invalid_owner
  from public.performance_results r left join public.learning_attempts a on a.id=r.attempt_id
), outputs as (
  select o.id, o.revoked_at is not null revoked,
    o.digest is distinct from encode(sha256(convert_to(b.body::text,'UTF8')),'hex')
      or o.platform_id is distinct from b.platform_id invalid_digest,
    coalesce(d.student_id,p.student_id) owner_id,coalesce(r.course_id,p.course_id) course_id,
    r.class_id,p.id is not null platform
  from private.practice_outputs o
  left join private.practice_output_bodies b on b.delivery_id=o.delivery_id and b.digest=o.digest
  left join private.platform_output_scopes p on p.id=o.platform_id and p.release_id=o.release_id
  left join public.class_task_deliveries d on o.platform_id is null and d.id=o.delivery_id and d.release_id=o.release_id
  left join public.class_task_releases r on r.id=d.release_id
), refs as (
  select h.class_id,h.course_id,h.student_id owner_id,i.snapshot_id,false platform
  from private.submission_output_references i left join class_history h on h.id=i.submission_id
  union all
  select null,a.course_id,a.user_id,i.snapshot_id,true
  from private.platform_submission_inputs i left join public.learning_attempts a on a.id=i.attempt_id
), scope_errors as (
  select count(*) bad from refs r left join outputs o on o.id=r.snapshot_id
  where o.owner_id is null or (o.class_id,o.course_id,o.owner_id,o.platform)
    is distinct from (r.class_id,r.course_id,r.owner_id,r.platform)
), progress as (
  select distinct student_id from public.class_course_access
), issued as (
  select m.* from progress x cross join lateral public.class_issued_micro_progress(x.student_id) m
)
select jsonb_build_object(
  'class', (select jsonb_build_object('receipts',count(*),'withdrawn',count(*) filter(where withdrawn),
    'visible',count(*) filter(where visible),'legacy',count(*) filter(where legacy),
    'withoutAttribution',count(*) filter(where unattributed),
    'invalid',count(*) filter(where invalid_digest or invalid_delivery)) from class_history),
  'receiptGroups',(select count(*) from receipt_groups),
  'receiptDigest',(select encode(sha256(convert_to(coalesce(string_agg(to_jsonb(g)::text,'|' order by
    to_jsonb(g)::text),''),'UTF8')),'hex') from receipt_groups g),
  'platform',(select jsonb_build_object('attempts',count(*),'withdrawn',count(a.withdrawn_at),
    'legacy',count(*) filter(where t.attempt_id is null)) from public.learning_attempts a
    left join private.platform_attempt_terms t on t.attempt_id=a.id),
  'evaluations',(select count(*) from results),'evaluationMismatch',(select count(*) from results where invalid_owner),
  'outputs',(select jsonb_build_object('versions',count(*),'revoked',count(*) filter(where revoked),
    'invalid',count(*) filter(where invalid_digest or owner_id is null)) from outputs),
  'references',(select count(*) from refs),'invalidReferences',(select bad from scope_errors),
  'visibleDeliveries',(select count(*) from public.visible_class_deliveries),
  'visiblePositions',(select count(*) from public.class_map_points),
  'issuedMicro',(select jsonb_build_object('paths',count(*),'complete',count(completed_at),
    'unavailable',count(*) filter(where not available and completed_at is null)) from issued),
  'reading',(select count(*) from public.visible_class_readings),
  'evidence',(select count(*) from public.knowledge_evidence)
) as reconciliation;
