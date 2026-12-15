-- Learner-owned withdrawal for a classwork submission.
--
-- A submission is never deleted. Withdrawal marks withdrawn_at, withdrawn_by
-- and withdrawal_source, keeps the original status/feedback/runs as history,
-- and makes the previous counting submission (or "started") the effective
-- state. Late teacher review is rejected by re-checking the marker under the
-- same row lock.

alter table public.class_task_submissions
  add column if not exists withdrawn_at timestamptz,
  add column if not exists withdrawn_by uuid references auth.users(id) on delete set null,
  add column if not exists withdrawal_source text;

alter table public.class_task_submissions
  drop constraint if exists class_task_submissions_withdrawal_source_check;
alter table public.class_task_submissions
  add constraint class_task_submissions_withdrawal_source_check
  check (withdrawal_source is null or withdrawal_source in ('panel','assistant'));

create index if not exists class_submissions_active_latest
  on public.class_task_submissions(delivery_id,created_at desc,id desc)
  where withdrawn_at is null;
create index if not exists class_submissions_withdrawn
  on public.class_task_submissions(delivery_id,withdrawn_at)
  where withdrawn_at is not null;

-- Latest receipts and navigation count only submissions that still count.
create or replace function public.classwork_latest_receipts(p_deliveries uuid[]) returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(latest)),'[]') from (
   select distinct on(delivery_id) id,delivery_id,created_at,status,metrics,feedback
   from public.class_task_submissions
   where delivery_id=any(p_deliveries) and withdrawn_at is null
   order by delivery_id,created_at desc,id desc
 ) latest
$$;
revoke all on function public.classwork_latest_receipts(uuid[]) from public,anon,authenticated;
grant execute on function public.classwork_latest_receipts(uuid[]) to service_role;

create or replace function public.classwork_navigation(p_actor uuid)
returns table(assigned bigint, todo bigint, pending bigint)
language sql stable security invoker set search_path='' as $$
  with roster as (
    select d.student_id,c.teacher_id,m.student_id is not null as current_member,
       (select s.status from public.class_task_submissions s
        where s.delivery_id=d.id and s.withdrawn_at is null
        order by s.created_at desc,s.id desc limit 1) as status
    from public.class_task_deliveries d
    join public.class_task_releases r on r.id=d.release_id
    join public.teaching_classes c on c.id=r.class_id
    left join public.teaching_class_members m on m.class_id=c.id and m.student_id=d.student_id
    where d.student_id=p_actor or c.teacher_id=p_actor
  )
  select count(*) filter(where student_id=p_actor and current_member),
    count(*) filter(where student_id=p_actor and current_member and (status is null or status='needs_revision')),
    count(*) filter(where teacher_id=p_actor and status='submitted') from roster
$$;
revoke all on function public.classwork_navigation(uuid) from public,anon,authenticated;
grant execute on function public.classwork_navigation(uuid) to service_role;

-- A resubmission is a new immutable row. Withdrawn rows do not block it, and a
-- reused request identity is never answered with a withdrawn row.
create or replace function public.submit_class_work(p_actor uuid,p_delivery uuid,p_release uuid,p_request uuid,p_runs jsonb,p_metrics jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare previous public.class_task_submissions; existing uuid;
begin
 perform 1 from public.class_task_deliveries d where d.id=p_delivery and d.student_id=p_actor and d.release_id=p_release and d.started_at is not null and exists(
 select from public.class_task_releases r join public.teaching_class_members m on m.class_id=r.class_id where r.id=d.release_id and m.student_id=p_actor) for update;
 if not found then raise insufficient_privilege; end if;
 select id into existing from public.class_task_submissions where delivery_id=p_delivery and request_id=p_request and runs=p_runs and withdrawn_at is null;
 if found then return existing; end if;
 if exists(select 1 from public.class_task_submissions where delivery_id=p_delivery and request_id=p_request) then
  raise exception 'classwork_request_used' using errcode='23505';
 end if;
 select * into previous from public.class_task_submissions where delivery_id=p_delivery and withdrawn_at is null order by created_at desc,id desc limit 1;
 if found and previous.status <> 'needs_revision' then raise serialization_failure; end if;
 insert into public.class_task_submissions(delivery_id,request_id,runs,metrics) values(p_delivery,p_request,p_runs,p_metrics) returning id into existing;
 return existing;
end $$;
revoke all on function public.submit_class_work(uuid,uuid,uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.submit_class_work(uuid,uuid,uuid,uuid,jsonb,jsonb) to service_role;

-- The authenticated owner may withdraw any counting submission, evaluated or
-- not. A repeat is idempotent and the original result/history is untouched.
create function public.withdraw_class_submission(
  p_actor uuid,p_submission uuid,p_source text
) returns table(
  submission_id uuid,delivery_id uuid,already_withdrawn boolean,restored_status text
)
language plpgsql security invoker set search_path='' as $$
declare
  submission public.class_task_submissions%rowtype;
  delivery public.class_task_deliveries%rowtype;
  release_row public.class_task_releases%rowtype;
  restored text;
begin
  if p_actor is null or p_submission is null then
    raise exception 'invalid_withdrawal_input' using errcode='22023';
  end if;
  if p_source is null or p_source not in ('panel','assistant') then
    raise exception 'invalid_withdrawal_source' using errcode='22023';
  end if;
  -- Serialize with teacher review (same submission row) and with submit (same
  -- delivery row) so a late result cannot attach itself to a withdrawn row.
  select s.* into submission from public.class_task_submissions s
  where s.id=p_submission for update;
  if submission.id is null then raise insufficient_privilege; end if;
  select d.* into delivery from public.class_task_deliveries d
  where d.id=submission.delivery_id and d.student_id=p_actor for update;
  if delivery.id is null then raise insufficient_privilege; end if;
  select r.* into release_row from public.class_task_releases r where r.id=delivery.release_id;
  if not exists(
    select 1 from public.teaching_class_members m
    where m.class_id=release_row.class_id and m.student_id=p_actor
  ) then raise insufficient_privilege; end if;

  if submission.withdrawn_at is not null then
    submission_id:=submission.id; delivery_id:=delivery.id;
    already_withdrawn:=true; restored_status:=null; return next; return;
  end if;

  update public.class_task_submissions s
  set withdrawn_at=now(),withdrawn_by=p_actor,withdrawal_source=p_source
  where s.id=submission.id;

  select s.status into restored from public.class_task_submissions s
  where s.delivery_id=delivery.id and s.withdrawn_at is null
  order by s.created_at desc,s.id desc limit 1;
  restored_status:=coalesce(restored,'started');

  submission_id:=submission.id; delivery_id:=delivery.id;
  already_withdrawn:=false; return next;
end $$;
revoke all on function public.withdraw_class_submission(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.withdraw_class_submission(uuid,uuid,text) to service_role;

-- Teacher review is transactional and refuses a withdrawn submission even when
-- it races with the learner's withdrawal.
create function public.review_class_submission(
  p_actor uuid,p_submission uuid,p_status text,p_feedback text
) returns table(submission_id uuid,submission_status text,submission_feedback text)
language plpgsql security invoker set search_path='' as $$
declare
  submission public.class_task_submissions%rowtype;
  saved public.class_task_submissions%rowtype;
begin
  if p_status is null or p_status not in ('accepted','needs_revision') then
    raise exception 'invalid_review_status' using errcode='22023';
  end if;
  if p_feedback is null or length(trim(p_feedback))=0 then
    raise exception 'invalid_review_feedback' using errcode='22023';
  end if;
  select s.* into submission
  from public.class_task_submissions s
  join public.class_task_deliveries d on d.id=s.delivery_id
  join public.class_task_releases r on r.id=d.release_id
  join public.teaching_classes c on c.id=r.class_id
  where s.id=p_submission and c.teacher_id=p_actor
  for update of s;
  if submission.id is null then raise insufficient_privilege; end if;
  if submission.withdrawn_at is not null then
    raise exception 'class_submission_withdrawn' using errcode='23514';
  end if;
  if submission.status <> 'submitted' then
    raise exception 'class_submission_already_reviewed' using errcode='23505';
  end if;
  update public.class_task_submissions s
  set status=p_status,feedback=p_feedback
  where s.id=submission.id
  returning s.* into saved;
  submission_id:=saved.id; submission_status:=saved.status; submission_feedback:=saved.feedback;
  return next;
end $$;
revoke all on function public.review_class_submission(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.review_class_submission(uuid,uuid,text,text) to service_role;
