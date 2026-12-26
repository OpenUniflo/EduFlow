-- Keep old reviews exactly as recorded. Only new decisions have item-level
-- evidence. The request log contains a fingerprint and the result identity,
-- never another copy of the student's work or the feedback.
alter table private.class_review_log add column judgments jsonb;
create table private.receipt_review_requests(
  reviewer_id uuid not null,
  request_id uuid not null,
  fingerprint bytea not null,
  result jsonb not null,
  primary key(reviewer_id,request_id)
);
alter table private.receipt_review_requests enable row level security;
revoke all on private.receipt_review_requests from public,anon,authenticated,service_role;

create function private.receipt_replay(actor uuid,request uuid,digest bytea) returns jsonb
language plpgsql set search_path='' as $$
declare prior private.receipt_review_requests;
begin
  if request is null then raise invalid_parameter_value; end if;
  select * into prior from private.receipt_review_requests where reviewer_id=actor and request_id=request;
  if not found then return null; end if;
  if prior.fingerprint is distinct from digest then
    raise exception 'review_request_changed' using errcode='PT409';
  end if;
  return prior.result;
end $$;

-- Validate ordered, original identities. Two positions can legitimately have
-- the same text. Neither missing items nor a supplied overall grade can pass.
create function private.checked_review_items(criteria jsonb,judgments jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare original jsonb; item jsonb; i integer; checked jsonb:='[]';
begin
  if jsonb_typeof(criteria) is distinct from 'array' or jsonb_typeof(judgments) is distinct from 'array'
    then raise invalid_parameter_value; end if;
  if jsonb_array_length(criteria) not between 1 and 100 or jsonb_array_length(criteria)<>jsonb_array_length(judgments)
    then raise invalid_parameter_value; end if;
  for i in 0..jsonb_array_length(criteria)-1 loop
    original:=criteria->i;
    if jsonb_typeof(original)='string' then original:=jsonb_build_object('rubric',original); end if;
    item:=judgments->i;
    if (jsonb_typeof(original)='object' and original-array['rubric','criterionId','version']='{}'::jsonb
        and jsonb_typeof(original->'rubric')='string' and original->>'rubric' ~ '[^[:space:]]'
        and (not (original ?| array['criterionId','version']) or
          (jsonb_typeof(original->'criterionId')='string' and original->>'criterionId' ~ '[^[:space:]]'
           and jsonb_typeof(original->'version')='number' and original->>'version' ~ '^[1-9][0-9]*$'))
        and jsonb_typeof(item)='object' and item->'index'=to_jsonb(i)
        and item-array['index','passed','evidence']=original
        and jsonb_typeof(item->'passed')='boolean' and jsonb_typeof(item->'evidence')='string'
        and item->>'evidence' ~ '[^[:space:]]' and length(btrim(item->>'evidence')) between 1 and 2000) is not true
      then raise exception 'invalid_rubric_judgments' using errcode='22023'; end if;
    checked:=checked||jsonb_build_array(item||jsonb_build_object('evidence',btrim(item->>'evidence')));
  end loop;
  return checked;
end $$;
revoke all on function private.checked_review_items(jsonb,jsonb),private.receipt_replay(uuid,uuid,bytea)
  from public,anon,authenticated,service_role;

-- A resubmission can follow a return in the same transaction. now() would
-- give all of those receipts one timestamp and order them by random UUID.
-- Timestamp the actual insert (after the delivery lock) and withdrawal.
alter table public.class_task_submissions alter column created_at set default clock_timestamp();
create or replace function private.stamp_class_review() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='INSERT' then
    new.reviewed_at:=null;
  else
    if old.status='submitted' and new.status in ('accepted','needs_revision') then
      new.reviewed_at:=clock_timestamp();
    else
      new.reviewed_at:=old.reviewed_at;
    end if;
    if old.withdrawn_at is null and new.withdrawn_at is not null then
      new.withdrawn_at:=clock_timestamp();
    end if;
  end if;
  return new;
end $$;
create or replace trigger stamp_class_review before insert or update of status,reviewed_at,withdrawn_at
  on public.class_task_submissions for each row execute function private.stamp_class_review();

-- Navigation uses the same effective, complete original basis as classReview.
-- A missing standard changes the teacher badge only, never student progress.
create or replace function public.classwork_navigation(p_actor uuid)
returns table(assigned bigint,todo bigint,pending bigint)
language sql stable security invoker set search_path='' as $$
  with student_tasks as (
    select d.id,row_number() over(partition by r.class_id,r.course_id,r.task_id order by r.ordinal desc) as position
    from public.visible_class_deliveries d join public.class_task_rounds r on r.round_id=d.round_id
    where d.student_id=p_actor
  ), current_status as (
    select (select s.status from public.class_task_submissions s where s.delivery_id=d.id
      and s.withdrawn_at is null order by s.created_at desc,s.id desc limit 1) as status
    from student_tasks d where d.position=1
  )
  select count(*),count(*) filter(where status is null or status='needs_revision'),
    (select count(*) from public.class_task_deliveries d
      join public.class_task_releases r on r.id=d.release_id
      join public.teaching_classes c on c.id=r.class_id
      join public.profiles p on p.id=c.teacher_id and p.role in ('teacher','admin')
      where c.teacher_id=p_actor and d.student_id<>p_actor
        and jsonb_typeof(r.requirements->'title')='string' and r.requirements->>'title' ~ '[^[:space:]]'
        and case when jsonb_typeof(r.requirements->'acceptanceCriteria')='array'
          then jsonb_array_length(r.requirements->'acceptanceCriteria') between 1 and 100
            and not exists(select from jsonb_array_elements(r.requirements->'acceptanceCriteria') criterion
              where jsonb_typeof(criterion)<>'string' or criterion#>>'{}' !~ '[^[:space:]]')
          else false end
        and (select s.status from public.class_task_submissions s
        where s.delivery_id=d.id and s.withdrawn_at is null order by s.created_at desc,s.id desc limit 1)='submitted')
  from current_status
$$;

-- The former writer accepted a conclusion in isolation. There is now one
-- service-only class writer, tied to a specific release and receipt.
drop function public.review_class_submission(uuid,uuid,text,text);
create function public.review_class_submission(
  p_actor uuid,p_submission uuid,p_release uuid,p_request uuid,p_feedback text,p_judgments jsonb
) returns table(submission_id uuid,submission_status text,submission_feedback text,criterion_review jsonb,reviewed_at timestamptz)
language plpgsql security definer set search_path='' as $$
declare
  work public.class_task_submissions;
  issued public.class_task_releases;
  checked jsonb; request_hash bytea; prior jsonb; conclusion text;
begin
  -- Use withdrawal's lock order, then hold the same delivery as a submit.
  select * into work from public.class_task_submissions where id=p_submission for update;
  if not found then raise insufficient_privilege; end if;
  select r.* into issued from public.class_task_deliveries d
    join public.class_task_releases r on r.id=d.release_id
    join public.teaching_classes c on c.id=r.class_id
    join public.profiles p on p.id=c.teacher_id and p.role in ('teacher','admin')
    where d.id=work.delivery_id and c.teacher_id=p_actor and d.student_id<>p_actor
    for update of d for share of r,c,p;
  if not found then raise insufficient_privilege; end if;
  if work.withdrawn_at is not null then
    raise exception 'class_submission_withdrawn' using errcode='23514';
  end if;
  if issued.id is distinct from p_release or coalesce(issued.requirements->>'title','') !~ '[^[:space:]]'
    or work.id is distinct from (select s.id from public.class_task_submissions s
      where s.delivery_id=work.delivery_id and s.withdrawn_at is null order by s.created_at desc,s.id desc limit 1)
    then raise exception 'class_review_stale' using errcode='PT409'; end if;
  if p_feedback is null or p_feedback !~ '[^[:space:]]' or length(btrim(p_feedback))>5000
    then raise invalid_parameter_value; end if;
  checked:=private.checked_review_items(issued.requirements->'acceptanceCriteria',p_judgments);
  conclusion:=case when exists(select from jsonb_array_elements(checked) x where x->'passed'='false'::jsonb)
    then 'needs_revision' else 'accepted' end;
  request_hash:=sha256(convert_to(jsonb_build_array('class',p_submission,p_release,btrim(p_feedback),checked)::text,'UTF8'));
  prior:=private.receipt_replay(p_actor,p_request,request_hash);
  if prior is null then
    if work.status<>'submitted' then raise exception 'class_submission_already_reviewed' using errcode='23505'; end if;
    update public.class_task_submissions set status=conclusion,feedback=btrim(p_feedback)
      where id=p_submission returning * into work;
    insert into private.class_review_log(submission_id,reviewer_id,reviewed_at,decision,feedback,release_id,criteria,judgments)
      values(work.id,p_actor,work.reviewed_at,work.status,work.feedback,issued.id,
        jsonb_strip_nulls(jsonb_build_object('acceptanceCriteria',issued.requirements->'acceptanceCriteria',
          'rubric',issued.requirements->'rubric','guidance',issued.requirements->'guidance')),checked);
    insert into private.receipt_review_requests values(p_actor,p_request,request_hash,to_jsonb(work.id));
  elsif prior<>to_jsonb(work.id) or work.status<>conclusion then
    raise exception 'class_review_stale' using errcode='PT409';
  end if;
  return query select work.id,work.status,work.feedback,l.judgments,work.reviewed_at
    from private.class_review_log l where l.submission_id=work.id and l.reviewer_id=p_actor;
end $$;

create function public.class_review_details(p_actor uuid,p_submission uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select l.judgments from private.class_review_log l
    join public.class_task_submissions s on s.id=l.submission_id
    join public.class_task_deliveries d on d.id=s.delivery_id and d.release_id=l.release_id
    join public.class_task_releases r on r.id=d.release_id
    join public.teaching_classes c on c.id=r.class_id
    join public.profiles p on p.id=p_actor
    where s.id=p_submission and (p_actor=d.student_id or
      (s.withdrawn_at is null and p.role in ('teacher','admin') and c.teacher_id=p_actor))
$$;
revoke all on function public.review_class_submission(uuid,uuid,uuid,uuid,text,jsonb),
  public.class_review_details(uuid,uuid) from public,anon,authenticated;
grant execute on function public.review_class_submission(uuid,uuid,uuid,uuid,text,jsonb),
  public.class_review_details(uuid,uuid) to service_role;

-- All evaluators and supplemental proofs serialize against standalone start,
-- resubmission and withdrawal. An Action has its own latest receipt.
create function private.lock_current_attempt(p_attempt uuid) returns public.learning_attempts
language plpgsql set search_path='' as $$
declare item public.learning_attempts;
begin
  select * into item from public.learning_attempts where id=p_attempt;
  if not found then raise exception 'formal_attempt_not_found' using errcode='P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended(item.user_id::text||':'||item.course_id||':'||item.assignment_id,0));
  select * into item from public.learning_attempts where id=p_attempt and withdrawn_at is null for update;
  if not found then raise exception 'formal_attempt_not_found' using errcode='P0002'; end if;
  if exists(select from public.learning_attempts a where a.user_id=item.user_id and a.course_id=item.course_id
    and a.assignment_id=item.assignment_id and a.withdrawn_at is null and a.attempt_number>item.attempt_number
    and a.action_run_id is not distinct from item.action_run_id)
    then raise exception 'review_receipt_superseded' using errcode='PT409'; end if;
  if item.action_run_id is null and exists(select from public.courses where id=item.course_id and course_type='standard') then
    perform from public.user_assignment_states s where s.user_id=item.user_id and s.course_id=item.course_id
      and s.assignment_id=item.assignment_id and s.submitted_at=item.submitted_at
      and s.status in ('submitted','needs_revision','accepted') for share;
    if not found then raise exception 'review_receipt_not_current' using errcode='PT409'; end if;
  end if;
  return item;
end $$;

create function private.lock_teacher_review(p_reviewer uuid,p_attempt uuid,p_revision text)
returns public.performance_results language plpgsql set search_path='' as $$
declare item public.learning_attempts; latest public.performance_results;
  title text; original jsonb; revision text;
begin
  item:=private.lock_current_attempt(p_attempt);
  perform from public.profiles where id=p_reviewer and id<>item.user_id and role in ('teacher','admin') for share;
  if not found then raise insufficient_privilege; end if;
  perform from public.courses where id=item.course_id for share;
  if not found then raise insufficient_privilege; end if;
  select * into latest from public.performance_results where attempt_id=p_attempt order by version desc limit 1 for share;
  if not found then raise exception 'review_result_not_found' using errcode='P0002'; end if;
  if exists(select from public.practice_review_courses(p_reviewer) c where c.course_id=item.course_id) then
    select t.terms->>'title',t.terms->'criteria',t.course_revision into title,original,revision
      from private.platform_attempt_terms t where t.attempt_id=p_attempt for share;
  else
    select v.assignment_title,v.criteria into title,original from public.private_workflow_reviews v
      where v.attempt_id=p_attempt and v.reviewer_id=p_reviewer and latest.outcome='pending' for share;
    if not found then raise insufficient_privilege; end if;
  end if;
  if p_revision is distinct from revision or coalesce(title,'') !~ '[^[:space:]]'
    or jsonb_typeof(original) is distinct from 'array' or jsonb_array_length(original)=0
    then raise exception 'practice_terms_changed' using errcode='PT409'; end if;
  return latest;
end $$;

create or replace function private.guard_practice_terms() returns trigger
language plpgsql security definer set search_path='' as $$
declare snapshot jsonb;
begin
  if new.version<=1 then return new; end if;
  perform private.lock_current_attempt(new.attempt_id);
  if (select r.outcome from public.performance_results r where r.attempt_id=new.attempt_id
        order by r.version desc limit 1) is distinct from 'pending'
    then raise exception 'review_result_closed' using errcode='23514'; end if;
  perform from public.courses where id=new.course_id and course_type='standard' and not class_scoped for share;
  if not found then return new; end if;
  if new.evaluator_kind='manual' then
    perform private.original_review_criteria(new.evaluated_by,new.attempt_id);
  else
    select terms into snapshot from private.platform_attempt_terms where attempt_id=new.attempt_id;
    if snapshot is null or snapshot is distinct from private.current_practice_terms(new.course_id,new.assignment_id)
      then raise exception 'practice_terms_changed' using errcode='PT409'; end if;
  end if;
  return new;
end $$;

-- Keep the existing versioned Result, event, Action and Evidence transaction.
-- Frozen criterion IDs/versions are evaluated in place even when retired.
-- New, independent proofs below still require an active bound version.
do $$
declare body text; first_line integer; last_line integer;
begin
  body:=pg_get_functiondef('public.record_personal_learning_review(uuid,uuid,jsonb)'::regprocedure);
  -- Share the same item bound as the classroom form and checked_review_items.
  body:=replace(body,'jsonb_array_length(p_judgments) not between 1 and 30',
    'jsonb_array_length(p_judgments) not between 1 and 100');
  first_line:=position('  configured:=jsonb_array_length(frozen_criteria);' in body);
  last_line:=position('  if passed_count=configured then' in body);
  if first_line=0 or last_line<=first_line or position('private.original_review_criteria(' in body)=0
    then raise exception 'Unexpected original decision transaction'; end if;
  body:=left(body,first_line-1)||$decision$
  frozen_judgments:=private.checked_review_items(frozen_criteria,p_judgments);
  configured:=jsonb_array_length(frozen_judgments);
  select count(*) into passed_count from jsonb_array_elements(frozen_judgments) item
    where item->'passed'='true'::jsonb;
$decision$||substr(body,last_line);
  execute body;
end $$;

create function private.check_review_proofs(p_proofs jsonb,p_result uuid) returns void
language plpgsql set search_path='' as $$
declare item jsonb;
begin
  if jsonb_typeof(p_proofs) is distinct from 'array' or jsonb_array_length(p_proofs)>100
    then raise invalid_parameter_value; end if;
  if exists(select from jsonb_array_elements(p_proofs) j group by j->'id',j->'version' having count(*)>1)
    then raise invalid_parameter_value; end if;
  for item in select value from jsonb_array_elements(p_proofs) loop
    if (jsonb_typeof(item)='object' and item-array['id','version','location']='{}'::jsonb
      and jsonb_typeof(item->'id')='string' and jsonb_typeof(item->'version')='number'
      and item->>'version' ~ '^[1-9][0-9]*$' and jsonb_typeof(item->'location')='string'
      and length(item->>'location') between 1 and 2000 and item->>'location' ~ '[^[:space:]]') is not true
      then raise invalid_parameter_value; end if;
    perform from public.mastery_criteria m where m.id=item->>'id' and m.version=(item->>'version')::int
      and m.status='active' for share;
    if not found then raise exception 'invalid_standard' using errcode='22023'; end if;
    if exists(select from public.work_standard_proofs p where p.result_id=p_result
        and p.criterion_id=item->>'id' and p.criterion_version=(item->>'version')::int)
      then raise exception 'proof_already_observed' using errcode='PT409'; end if;
  end loop;
end $$;
revoke all on function private.lock_current_attempt(uuid),private.lock_teacher_review(uuid,uuid,text),
  private.check_review_proofs(jsonb,uuid) from public,anon,authenticated,service_role;

-- Retire the unversioned public calls. Keep their existing evidence handling
-- only as an internal implementation reached after the locked checks.
alter function public.review_work_and_standards(uuid,uuid,jsonb,jsonb) set schema private;
alter function public.supplement_work_proofs(uuid,uuid,uuid,jsonb) set schema private;
revoke all on function private.review_work_and_standards(uuid,uuid,jsonb,jsonb),
  private.supplement_work_proofs(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create function public.review_work_and_standards(
  p_reviewer uuid,p_attempt uuid,p_expected_result uuid,p_revision text,p_request uuid,p_judgments jsonb,p_proofs jsonb
) returns table(result_id uuid,outcome text) language plpgsql security definer set search_path='' as $$
declare latest public.performance_results; request_hash bytea; prior jsonb; graded record;
begin
  latest:=private.lock_teacher_review(p_reviewer,p_attempt,p_revision);
  request_hash:=sha256(convert_to(jsonb_build_array('platform',p_attempt,p_expected_result,p_revision,p_judgments,p_proofs)::text,'UTF8'));
  prior:=private.receipt_replay(p_reviewer,p_request,request_hash);
  if prior is not null then
    if prior<>to_jsonb(latest.id) then raise exception 'stale_result' using errcode='PT409'; end if;
    return query select latest.id,latest.outcome;
    return;
  end if;
  if latest.outcome<>'pending' then raise exception 'review_result_closed' using errcode='23514'; end if;
  if latest.id is distinct from p_expected_result then raise exception 'stale_result' using errcode='PT409'; end if;
  perform private.check_review_proofs(p_proofs,null);
  select * into strict graded from private.review_work_and_standards(p_reviewer,p_attempt,p_judgments,p_proofs);
  insert into private.receipt_review_requests values(p_reviewer,p_request,request_hash,to_jsonb(graded.result_id));
  return query select graded.result_id,graded.outcome;
end $$;

create function public.supplement_work_proofs(
  p_reviewer uuid,p_attempt uuid,p_expected_result uuid,p_revision text,p_request uuid,p_proofs jsonb
) returns integer language plpgsql security definer set search_path='' as $$
declare latest public.performance_results; request_hash bytea; prior jsonb; added integer;
begin
  latest:=private.lock_teacher_review(p_reviewer,p_attempt,p_revision);
  if latest.outcome='pending' or latest.id is distinct from p_expected_result
    then raise exception 'stale_result' using errcode='PT409'; end if;
  request_hash:=sha256(convert_to(jsonb_build_array('supplement',p_attempt,p_expected_result,p_revision,p_proofs)::text,'UTF8'));
  prior:=private.receipt_replay(p_reviewer,p_request,request_hash);
  if prior is not null then return prior::integer; end if;
  perform private.check_review_proofs(p_proofs,p_expected_result);
  added:=private.supplement_work_proofs(p_reviewer,p_attempt,p_expected_result,p_proofs);
  if added is distinct from jsonb_array_length(p_proofs) then raise exception 'stale_proof' using errcode='PT409'; end if;
  insert into private.receipt_review_requests values(p_reviewer,p_request,request_hash,to_jsonb(added));
  return added;
end $$;
revoke all on function public.review_work_and_standards(uuid,uuid,uuid,text,uuid,jsonb,jsonb),
  public.supplement_work_proofs(uuid,uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.review_work_and_standards(uuid,uuid,uuid,text,uuid,jsonb,jsonb),
  public.supplement_work_proofs(uuid,uuid,uuid,text,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
