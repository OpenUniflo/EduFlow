-- Course submissions and practice Actions share immutable attempts, their
-- numbering and their evidence, but only ordinary attempts own course status.
-- Bind this writer from the four existing commands at definition time.  A
-- caller never supplies an asserted run status, assignment or binding.
create function private.write_practice_attempt(
  actor uuid, course_ref text, task_ref text, run_ref uuid, conversation boolean,
  request_key text, response_body jsonb, decision text, score_value numeric,
  feedback_value jsonb, evaluator text
) returns table(attempt_id uuid, result_id uuid, outcome text, duplicate boolean)
language plpgsql security invoker set search_path='' as $$
declare
  original public.edge_action_runs%rowtype;
  execution public.edge_action_runs%rowtype;
  existing public.learning_attempts%rowtype;
  saved_attempt uuid; saved_result uuid; next_attempt integer;
  now_at timestamptz:=now();
begin
  if actor is null then raise exception 'learner_not_found' using errcode='P0002'; end if;
  if run_ref is null and (course_ref is null or task_ref is null) then
    raise exception 'assignment_not_found' using errcode='P0002';
  end if;
  if run_ref is not null then
    select * into original from public.edge_action_runs where id=run_ref and user_id=actor;
    if not found or original.assignment_id is null then
      raise exception 'Assignment action unavailable' using errcode='P0002';
    end if;
    course_ref:=original.course_id;
    task_ref:=original.assignment_id;
    perform pg_advisory_xact_lock(hashtextextended('criterion-evidence:'||actor::text,0));
    perform pg_advisory_xact_lock(hashtextextended('personal-route:'||actor::text||':'||course_ref,0));
    perform pg_advisory_xact_lock(hashtextextended(
      actor::text||':'||course_ref||':'||public.capability_scope_key(original.edge_id,original.node_id)::text,0));
  elsif not conversation then
    -- Only the original SECURITY DEFINER ordinary protocol checks auth.users
    -- directly. An Action already proves its owner through its composite FK.
    perform from auth.users where id=actor;
    if not found then raise exception 'learner_not_found' using errcode='P0002'; end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||course_ref||':'||task_ref,0));
  if run_ref is not null then
    select * into execution from public.edge_action_runs where id=run_ref and user_id=actor
      and course_id=course_ref and assignment_id=task_ref and execution_version=2
      and node_id is not distinct from original.node_id and edge_id is not distinct from original.edge_id for update;
    if not found then raise exception 'Assignment action unavailable' using errcode='P0002'; end if;
  end if;
  if length(coalesce(request_key,'')) not between 8 and 160 then
    raise exception 'invalid_idempotency_key' using errcode='22023';
  end if;
  if jsonb_typeof(response_body) is distinct from 'object' or decision not in ('passed','failed','pending')
    or evaluator not in ('rule','manual','ai') then
    raise exception 'invalid_attempt_result' using errcode='22023';
  end if;
  if conversation and response_body->>'submissionMode' is distinct from 'conversation' then
    raise exception 'Conversation authority required' using errcode='22023';
  end if;
  -- One key for the entire assignment. Retain genuine Action retries even
  -- after the run has completed. No retry may substitute another execution.
  select * into existing from public.learning_attempts where user_id=actor
    and course_id=course_ref and assignment_id=task_ref and idempotency_key=request_key;
  if found and (existing.action_run_id is distinct from run_ref or existing.response is distinct from response_body) then
    raise exception 'idempotency_key_reused_with_different_response' using errcode='23505';
  end if;
  if run_ref is not null and existing.id is null then
    if execution.status<>'in_progress' then
      raise exception 'Assignment action is not running' using errcode='23514';
    end if;
    perform public.require_action_execution_conditions(actor,course_ref,execution.action_id,execution.binding_id,run_ref);
    perform from public.knowledge_edge_actions template join public.course_action_bindings b on b.id=execution.binding_id
      where template.id=execution.action_id and b.action_id=template.id and b.course_id=course_ref and b.assignment_id=task_ref
        and template.updated_at=(execution.execution_snapshot->'action'->>'updated_at')::timestamptz
        and b.updated_at=(execution.execution_snapshot->'binding'->>'updated_at')::timestamptz for share of template,b;
    if not found then raise exception 'Execution snapshot changed' using errcode='PT409'; end if;
  end if;
  if run_ref is null or existing.id is null then
    if conversation then
      perform from public.courses c join public.practice_tasks(actor,course_ref) a on a.course_id=c.id
        where c.id=course_ref and a.id=task_ref and c.lifecycle='published';
    else
      perform from public.courses c join public.course_assignments a on a.course_id=c.id
        where c.id=course_ref and a.id=task_ref and c.lifecycle='published';
    end if;
    if not found then raise exception 'assignment_not_found' using errcode='P0002'; end if;
  end if;
  if existing.id is not null then
    return query select existing.id,r.id,r.outcome,true from public.performance_results r
      where r.attempt_id=existing.id and r.user_id=actor and r.course_id=course_ref and r.assignment_id=task_ref
      order by r.version desc limit 1;
    return;
  end if;
  if conversation then
    if run_ref is null and exists(select from public.user_assignment_states where user_id=actor
      and course_id=course_ref and assignment_id=task_ref and status in ('submitted','accepted','completed')) then
      raise exception 'assignment_review_already_submitted' using errcode='23514';
    end if;
    perform from public.user_evidence_sources where id in (
      select value::uuid from jsonb_array_elements_text(coalesce(response_body->'attachmentSourceIds','[]'))
    ) order by id for update;
    if exists(select 1 from jsonb_array_elements_text(coalesce(response_body->'attachmentSourceIds','[]')) item
      where not exists(select from public.user_evidence_sources s where s.id=item.value::uuid and s.user_id=actor
        and s.parse_status='ready' and s.archived_at is null and s.source_sha256 is not null)) then
      raise exception 'Owned ready attachment required' using errcode='23514';
    end if;
  end if;

  select coalesce(max(a.attempt_number),0)+1 into next_attempt from public.learning_attempts a
    where a.user_id=actor and a.course_id=course_ref and a.assignment_id=task_ref;
  insert into public.learning_attempts(user_id,course_id,assignment_id,action_run_id,attempt_number,idempotency_key,response,submitted_at)
    values(actor,course_ref,task_ref,run_ref,next_attempt,request_key,response_body,now_at) returning id into saved_attempt;
  insert into public.learning_events(user_id,event_type,course_id,assignment_id,attempt_id,payload,occurred_at)
    values(actor,'assignment_attempted',course_ref,task_ref,saved_attempt,jsonb_build_object('attemptNumber',next_attempt),now_at);
  insert into public.performance_results(attempt_id,user_id,course_id,assignment_id,version,outcome,score,feedback,evaluator_kind,evaluated_at)
    values(saved_attempt,actor,course_ref,task_ref,1,decision,score_value,coalesce(feedback_value,'{}'::jsonb),evaluator,now_at)
    returning id into saved_result;
  insert into public.learning_events(user_id,event_type,course_id,assignment_id,attempt_id,result_id,payload,occurred_at)
    values(actor,'performance_resulted',course_ref,task_ref,saved_attempt,saved_result,
      jsonb_build_object('outcome',decision,'evaluatorKind',evaluator),now_at);
  if run_ref is null then
    insert into public.user_assignment_states(user_id,course_id,assignment_id,status,progress,started_at,submitted_at,accepted_at,updated_at)
      values(actor,course_ref,task_ref,case decision when 'passed' then 'accepted' when 'failed' then 'needs_revision' else 'submitted' end,
        case decision when 'passed' then 100 when 'failed' then 50 else 75 end,
        now_at,now_at,case when decision='passed' then now_at end,now_at)
    on conflict(user_id,course_id,assignment_id) do update set
      status=case when user_assignment_states.status='accepted' then 'accepted' else excluded.status end,
      progress=greatest(user_assignment_states.progress,excluded.progress),
      started_at=coalesce(user_assignment_states.started_at,excluded.started_at),submitted_at=excluded.submitted_at,
      accepted_at=coalesce(user_assignment_states.accepted_at,excluded.accepted_at),updated_at=excluded.updated_at;
  else
    update public.edge_action_runs set assignment_attempt_id=saved_attempt,status='completed',
      completed_at=coalesce(completed_at,now_at),updated_at=now_at where id=run_ref;
  end if;
  if decision='passed' then
    insert into public.knowledge_evidence(user_id,node_id,event_type,source_entity_id,outcome,context,occurred_at)
    select actor,ac.node_id,'assignment_accepted',saved_result::text,'accepted',jsonb_build_object(
      'courseId',course_ref,'assignmentId',task_ref,'attemptId',saved_attempt,'resultId',saved_result,'evaluatorKind',evaluator),now_at
    from (
      select node_id from public.practice_coverages(actor,course_ref) where conversation and course_id=course_ref and assignment_id=task_ref
      union all
      select node_id from public.assignment_coverages where not conversation and course_id=course_ref and assignment_id=task_ref
    ) ac
    on conflict(user_id,node_id,event_type,source_entity_id) do nothing;
  end if;
  return query select saved_attempt,saved_result,decision,false;
end $$;
revoke all on function private.write_practice_attempt(uuid,text,text,uuid,boolean,text,jsonb,text,numeric,jsonb,text)
  from public,anon,authenticated,service_role;
grant execute on function private.write_practice_attempt(uuid,text,text,uuid,boolean,text,jsonb,text,numeric,jsonb,text)
  to service_role;


CREATE OR REPLACE FUNCTION public.record_assignment_attempt(p_learner_user_id uuid, p_course_id text, p_assignment_id text,
  p_idempotency_key text, p_response jsonb, p_outcome text, p_score numeric,
  p_feedback jsonb, p_evaluator_kind text)
 RETURNS TABLE(attempt_id uuid, result_id uuid, outcome text, duplicate boolean)
 language sql security definer set search_path=''
begin atomic
  select * from private.write_practice_attempt(p_learner_user_id,p_course_id,p_assignment_id,null,false,
    p_idempotency_key,p_response,p_outcome,p_score,p_feedback,p_evaluator_kind);
end;

CREATE OR REPLACE FUNCTION public.record_action_assignment_attempt(p_user_id uuid, p_run_id uuid,
  p_idempotency_key text, p_response jsonb, p_outcome text, p_score numeric,
  p_feedback jsonb, p_evaluator_kind text)
 RETURNS TABLE(attempt_id uuid, result_id uuid, outcome text, duplicate boolean)
 language sql security invoker set search_path=''
begin atomic
  select * from private.write_practice_attempt(p_user_id,null,null,p_run_id,false,
    p_idempotency_key,p_response,p_outcome,p_score,p_feedback,p_evaluator_kind);
end;

CREATE OR REPLACE FUNCTION public.record_conversation_assignment_attempt(p_learner_user_id uuid, p_course_id text, p_assignment_id text,
  p_idempotency_key text, p_response jsonb, p_outcome text, p_score numeric,
  p_feedback jsonb, p_evaluator_kind text)
 RETURNS TABLE(attempt_id uuid, result_id uuid, outcome text, duplicate boolean)
 language sql security invoker set search_path=''
begin atomic
  select * from private.write_practice_attempt(p_learner_user_id,p_course_id,p_assignment_id,null,true,
    p_idempotency_key,p_response,p_outcome,p_score,p_feedback,p_evaluator_kind);
end;

CREATE OR REPLACE FUNCTION public.record_conversation_action_assignment_attempt(p_user_id uuid, p_run_id uuid,
  p_idempotency_key text, p_response jsonb, p_outcome text, p_score numeric,
  p_feedback jsonb, p_evaluator_kind text)
 RETURNS TABLE(attempt_id uuid, result_id uuid, outcome text, duplicate boolean)
 language sql security invoker set search_path=''
begin atomic
  select * from private.write_practice_attempt(p_user_id,null,null,p_run_id,true,
    p_idempotency_key,p_response,p_outcome,p_score,p_feedback,p_evaluator_kind);
end;

-- Before the split, withdrawing an Action could create an apparently
-- started ordinary assignment without any independent evidence of a start.
-- Preserve the row as-is. Only these pre-existing ambiguous starts require
-- a fresh, explicit ordinary start. No ongoing shadow progress is maintained.
create table private.unproven_action_starts(
  user_id uuid, course_id text, assignment_id text,
  primary key(user_id,course_id,assignment_id),
  foreign key(user_id,course_id,assignment_id)
    references public.user_assignment_states(user_id,course_id,assignment_id) on delete cascade
);
revoke all on private.unproven_action_starts from public,anon,authenticated,service_role;

insert into private.unproven_action_starts
select s.user_id,s.course_id,s.assignment_id
from public.user_assignment_states s join public.courses c on c.id=s.course_id
where c.course_type='standard' and not c.class_scoped and s.status='started'
  and s.submitted_at is null and s.accepted_at is null
  and exists(select from public.learning_attempts a
    where (a.user_id,a.course_id,a.assignment_id)=(s.user_id,s.course_id,s.assignment_id)
      and a.action_run_id is not null and a.withdrawn_at is not null)
  and not exists(select from public.learning_attempts a
    where (a.user_id,a.course_id,a.assignment_id)=(s.user_id,s.course_id,s.assignment_id)
      and a.action_run_id is null);

-- Correct a mixed projection only from a matching original receipt, its
-- own recorded result and an existing, authorized frozen edition. Never
-- manufacture an enrollment or infer a submission from a course status.
with mixed as (
  select s.user_id,s.course_id,s.assignment_id,s.status,e.revision,e.evaluation_basis->s.assignment_id as basis
  from public.user_assignment_states s
  join public.courses c on c.id=s.course_id and c.lifecycle='published' and c.course_type='standard' and not c.class_scoped
  join private.platform_enrollments en on en.student_id=s.user_id and en.course_id=s.course_id
  join private.platform_editions e on (e.course_id,e.revision)=(en.course_id,en.revision)
    and e.content#>>'{courses,id}'=c.id and e.content#>>'{courses,revision}'=e.revision
  where s.status in ('submitted','accepted','needs_revision')
    and exists(select from public.learning_attempts a
      where (a.user_id,a.course_id,a.assignment_id)=(s.user_id,s.course_id,s.assignment_id)
        and a.action_run_id is not null)
), recovery as (
  select m.*,case when a.withdrawn_at is not null then 'started'
    when r.outcome='passed' then 'accepted' when r.outcome='failed' then 'needs_revision'
    else 'submitted' end as restored,
    case when a.withdrawn_at is null then a.submitted_at end as submitted,
    case when a.withdrawn_at is null and r.outcome='passed' then r.evaluated_at end as accepted
  from mixed m join lateral (
    select a.* from public.learning_attempts a
    where (a.user_id,a.course_id,a.assignment_id)=(m.user_id,m.course_id,m.assignment_id)
      and a.action_run_id is null
    order by (a.withdrawn_at is null) desc,a.attempt_number desc,a.id desc limit 1
  ) a on true
  join private.platform_attempt_terms t on t.attempt_id=a.id and t.course_revision=m.revision
    and t.terms=m.basis and t.terms=private.student_practice_terms(m.user_id,m.course_id,m.assignment_id)
  join lateral (
    select pr.outcome,pr.evaluated_at from public.performance_results pr
    where pr.attempt_id=a.id and (pr.user_id,pr.course_id,pr.assignment_id)=(m.user_id,m.course_id,m.assignment_id)
    order by pr.version desc limit 1
  ) r on r.outcome in ('passed','failed','pending')
)
update public.user_assignment_states s
  set status=r.restored,submitted_at=r.submitted,accepted_at=r.accepted,
      progress=case r.restored when 'accepted' then 100 when 'needs_revision' then 50 when 'submitted' then 75 else 1 end
from recovery r
where (s.user_id,s.course_id,s.assignment_id,s.status)=(r.user_id,r.course_id,r.assignment_id,r.status)
  and (s.status,s.submitted_at,s.accepted_at) is distinct from (r.restored,r.submitted,r.accepted);

CREATE OR REPLACE FUNCTION public.start_practice(p_actor uuid, p_course text, p_task text, p_repeat uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare state text;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_actor::text||':'||p_course||':'||p_task,0));
  perform from public.courses where id=p_course and lifecycle='published' for share;
  if not found then raise insufficient_privilege; end if;
  select status into state from public.user_assignment_states where user_id=p_actor and course_id=p_course
    and assignment_id=p_task for update;
  -- A new assessment attached to an older unversioned task requires new work.
  -- This exception never reopens a submitted task or an unchanged acceptance.
  if state in ('submitted','accepted','completed') and not (state='accepted' and exists(
    select from public.learning_attempts a join private.platform_attempt_terms t on t.attempt_id=a.id
    where a.id=p_repeat and a.user_id=p_actor and a.course_id=p_course and a.assignment_id=p_task
      and a.action_run_id is null and a.withdrawn_at is null
      and not exists(select from public.platform_course_editions(p_actor,array[p_course]))
      and t.terms is distinct from private.current_practice_terms(p_course,p_task)
      and not exists(select from public.learning_attempts b where b.user_id=p_actor and b.course_id=p_course
        and b.assignment_id=p_task and b.action_run_id is null and b.withdrawn_at is null
        and b.attempt_number>a.attempt_number)
  )) then raise exception 'assignment_review_already_submitted' using errcode='23514'; end if;
  if state='started' and p_repeat is null then
    delete from private.unproven_action_starts
      where user_id=p_actor and course_id=p_course and assignment_id=p_task;
    if found then
      update public.user_assignment_states set started_at=now(),updated_at=now()
        where user_id=p_actor and course_id=p_course and assignment_id=p_task;
    end if;
  end if;
  insert into public.user_assignment_states(user_id,course_id,assignment_id,status,progress,started_at,updated_at)
    values(p_actor,p_course,p_task,'started',1,now(),now())
  on conflict(user_id,course_id,assignment_id) do update set
    status='started',progress=1,started_at=coalesce(user_assignment_states.started_at,now()),
    submitted_at=null,accepted_at=null,updated_at=now()
  where user_assignment_states.status in ('not_started','accepted');
  perform public.start_assignment_learning_state(p_actor,p_course,p_task);
end $function$;

CREATE OR REPLACE FUNCTION public.withdraw_learning_attempt(p_user_id uuid, p_attempt_id uuid, p_source text)
 RETURNS TABLE(attempt_id uuid, course_id text, assignment_id text, already_withdrawn boolean, restored_status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  attempt_record public.learning_attempts%rowtype;
  latest_attempt public.learning_attempts%rowtype;
  latest_result public.performance_results%rowtype;
  node_id text; now_at timestamptz := now();
  scope_run public.edge_action_runs%rowtype;
  occupied boolean;
  recovery text;
begin
  if p_user_id is null or p_attempt_id is null then
    raise exception 'invalid_withdrawal_input' using errcode='22023';
  end if;
  if p_source is null or p_source not in ('panel','assistant') then
    raise exception 'invalid_withdrawal_source' using errcode='22023';
  end if;
  -- Serialize with AI finalization for the same Attempt.
  perform pg_advisory_xact_lock(hashtextextended('assignment-ai-eval:'||p_attempt_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text||':'||p_attempt_id::text,0));
  select * into attempt_record from public.learning_attempts
  where id=p_attempt_id and user_id=p_user_id;
  if attempt_record.id is null then
    raise exception 'attempt_not_found' using errcode='P0002';
  end if;

  if attempt_record.action_run_id is not null then
    select * into scope_run from public.edge_action_runs r
    where r.id=attempt_record.action_run_id and r.user_id=p_user_id
      and r.course_id=attempt_record.course_id and r.assignment_id=attempt_record.assignment_id;
    if found then
      -- Serialize with selection before taking the assignment and row locks.
      perform pg_advisory_xact_lock(hashtextextended('criterion-evidence:'||p_user_id::text,0));
      perform pg_advisory_xact_lock(hashtextextended('personal-route:'||p_user_id::text||':'||scope_run.course_id,0));
      perform pg_advisory_xact_lock(hashtextextended(
        p_user_id::text||':'||scope_run.course_id||':'||public.capability_scope_key(scope_run.edge_id,scope_run.node_id)::text,0));
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text||':'||attempt_record.course_id||':'||attempt_record.assignment_id,0));

  select * into strict attempt_record from public.learning_attempts
    where id=p_attempt_id and user_id=p_user_id for update;
  if attempt_record.withdrawn_at is not null then
    attempt_id:=attempt_record.id; course_id:=attempt_record.course_id; assignment_id:=attempt_record.assignment_id;
    already_withdrawn:=true; restored_status:=null; return next; return;
  end if;

  update public.learning_attempts
  set withdrawn_at=now_at, withdrawn_by=p_user_id, withdrawal_source=p_source
  where id=attempt_record.id;

  -- Evidence produced by this Attempt's Results is no longer evidence.
  delete from public.knowledge_evidence evidence
  where evidence.user_id=p_user_id
    and evidence.source_entity_id in (
      select result.id::text from public.performance_results result
      where result.attempt_id=attempt_record.id
    );

  if attempt_record.action_run_id is null then
    -- Restore the Assignment state to the latest Attempt that still counts.
    select * into latest_attempt from public.learning_attempts attempt
    where attempt.user_id=p_user_id and attempt.course_id=attempt_record.course_id
      and attempt.assignment_id=attempt_record.assignment_id
      and attempt.action_run_id is null and attempt.withdrawn_at is null
    order by attempt.attempt_number desc limit 1;

    if latest_attempt.id is not null then
      select * into latest_result from public.performance_results result
      where result.attempt_id=latest_attempt.id and result.user_id=p_user_id
          and result.course_id=latest_attempt.course_id and result.assignment_id=latest_attempt.assignment_id
        order by result.version desc limit 1;
      update public.user_assignment_states state set
        status=case latest_result.outcome when 'passed' then 'accepted' when 'failed' then 'needs_revision' else 'submitted' end,
        progress=case latest_result.outcome when 'passed' then 100 when 'failed' then 50 else 75 end,
        submitted_at=latest_attempt.submitted_at,
        accepted_at=case when latest_result.outcome='passed' then latest_result.evaluated_at else null end,
        updated_at=now_at
      where state.user_id=p_user_id and state.course_id=attempt_record.course_id
        and state.assignment_id=attempt_record.assignment_id;
      restored_status:=case latest_result.outcome when 'passed' then 'accepted' when 'failed' then 'needs_revision' else 'submitted' end;
    else
      update public.user_assignment_states state set
        status='started', progress=1, submitted_at=null, accepted_at=null, updated_at=now_at
      where state.user_id=p_user_id and state.course_id=attempt_record.course_id
        and state.assignment_id=attempt_record.assignment_id;
      restored_status:='started';
    end if;
  elsif scope_run.id=attempt_record.action_run_id then
    -- A second Action in this scope has priority. A former completion
    -- cannot invalidate or replace its active successor.
    perform 1 from public.edge_action_runs r
      where r.id=scope_run.id and r.user_id=p_user_id and r.course_id=attempt_record.course_id
        and r.assignment_id=attempt_record.assignment_id and r.assignment_attempt_id=attempt_record.id
        and r.status='completed' for update;
    if found then
      select exists(select from public.edge_action_runs other
        where other.user_id=p_user_id and other.course_id=scope_run.course_id
        and other.id<>scope_run.id and other.status in ('selected','in_progress')
        and (other.edge_id=scope_run.edge_id or other.node_id=scope_run.node_id)
      ) into occupied;
      update public.edge_action_runs r set
        status=case when occupied then 'cancelled' else 'in_progress' end,
        assignment_attempt_id=null, completed_at=null, updated_at=now_at
      where r.id=scope_run.id;
      recovery:=case when occupied then 'slot_in_use' else 'resumed' end;
      restored_status:=case when not occupied then 'started' end;
    end if;
  end if;

  for node_id in
    select distinct coverage.node_id from public.practice_coverages(p_user_id,attempt_record.course_id) coverage
    where coverage.course_id=attempt_record.course_id
      and coverage.assignment_id=attempt_record.assignment_id
    union
    select original.node_id from private.review_coverage(attempt_record.id) original
    order by 1
  loop
    perform public.reconcile_knowledge_state_after_withdrawal(p_user_id,node_id,attempt_record.course_id);
  end loop;

  insert into public.learning_events(user_id,event_type,course_id,assignment_id,attempt_id,payload,occurred_at)
  values(
    p_user_id,'assignment_withdrawn',attempt_record.course_id,attempt_record.assignment_id,attempt_record.id,
    jsonb_build_object('attemptNumber',attempt_record.attempt_number,'source',p_source,'withdrawnBy',p_user_id,'restoredStatus',restored_status)
      || case when recovery is null then '{}'::jsonb else
        jsonb_build_object('actionRunId',attempt_record.action_run_id,'actionRecovery',recovery) end,
    now_at
  );

  attempt_id:=attempt_record.id; course_id:=attempt_record.course_id; assignment_id:=attempt_record.assignment_id;
  already_withdrawn:=false; return next;
end $function$;

do $$
declare body text; old text;
begin
  -- Preserve signatures, modes, privileges, evidence and review transactions.
  -- The older overload without a receipt is still not a run selector.
  body:=pg_get_functiondef('public.record_manual_assignment_review(uuid,text,text,uuid)'::regprocedure);
  old:='a.withdrawn_at is null order by a.attempt_number';
  if strpos(body,old)=0 then raise exception 'Manual review selector changed'; end if;
  execute replace(body,old,'a.action_run_id is null and '||old);

  body:=pg_get_functiondef('public.record_manual_assignment_review(uuid,text,text,uuid,uuid)'::regprocedure);
  old:='where user_id=p_learner_user_id and course_id=p_course_id and assignment_id=p_assignment_id;';
  if strpos(body,old)=0 then raise exception 'Manual approval changed'; end if;
  execute replace(body,old,'where exists(select from public.learning_attempts a
    where a.id=target_attempt and a.action_run_id is null) and '||substr(old,7));

  body:=pg_get_functiondef('public.record_personal_learning_review(uuid,uuid,jsonb)'::regprocedure);
  old:='and status=''submitted'';';
  if strpos(body,old)=0 then raise exception 'Return decision changed'; end if;
  execute replace(body,old,'and submission.action_run_id is null '||old);

  body:=pg_get_functiondef('public.record_assignment_ai_evaluation(uuid,uuid,text,numeric,jsonb,text,text)'::regprocedure);
  old:='insert into user_assignment_states';
  if strpos(body,old)=0 or strpos(body,'updated_at=excluded.updated_at;')=0 then
    raise exception 'Evaluation status update changed';
  end if;
  body:=replace(body,old,'if attempt_record.action_run_id is null then '||old);
  old:='updated_at=excluded.updated_at;';
  execute replace(body,old,old||' end if;');

  -- Withdrawing removes mastery evidence, not the fact that the learner
  -- practiced. Consult the original coverage for an Action without a state.
  body:=pg_get_functiondef('public.reconcile_knowledge_state_after_withdrawal(uuid,text,text)'::regprocedure);
  old:=') into has_practice;';
  if strpos(body,old)=0 then raise exception 'Withdrawal knowledge policy changed'; end if;
  execute replace(body,old,$add$) or exists (
    select from public.learning_attempts a
      cross join lateral private.review_coverage(a.id) cov
    where a.user_id=p_user_id and a.course_id=p_course_id and a.action_run_id is not null
      and cov.node_id=p_node_id
  ) into has_practice;$add$);

  -- Return only the learner's uncertainty, not the private reason or run.
  body:=pg_get_functiondef('public.learner_practice_facts(uuid,text[])'::regprocedure);
  old:='from evidence s';
  if strpos(body,old)=0 then raise exception 'Practice fact projection changed'; end if;
  execute replace(body,old,old||$add$
  union all
  select m.course_id,m.assignment_id,c.revision,null,null,false,false,false,
    null,null,null,'unverified_start',s.updated_at
  from private.unproven_action_starts m
  join public.user_assignment_states s using(user_id,course_id,assignment_id)
  join selected c on c.id=m.course_id
  where m.user_id=p_actor and s.status='started'$add$);

  body:=pg_get_functiondef('private.capture_practice_terms()'::regprocedure);
  old:='select revision into revision_id from public.courses';
  if strpos(body,old)=0 then raise exception 'Receipt binding changed'; end if;
  execute replace(body,old,$add$if new.action_run_id is null and exists(
    select from private.unproven_action_starts m
    where (m.user_id,m.course_id,m.assignment_id)=(new.user_id,new.course_id,new.assignment_id)
  ) then raise exception 'assignment_not_started' using errcode='PT409'; end if;
  $add$||old);

  -- A withdrawal of an old receipt isn't a new enrollment in today's task.
  body:=pg_get_functiondef('private.pin_platform_start()'::regprocedure);
  old:='if tg_table_name=''user_micro_path_progress'' then';
  if strpos(body,old)=0 then raise exception 'Practice enrollment trigger changed'; end if;
  execute replace(body,old,$add$if tg_table_name='learning_attempts' and tg_op='UPDATE' then
    if new.withdrawn_at is not null then return new; end if;
  end if;
  $add$||old);
end $$;

notify pgrst,'reload schema';
