-- Keep the public conversation entrypoints (and
-- the browser caller's bound reference) intact. The transaction has only
-- one source of tasks and coverages for ordinary and Action receipts.
create function private.write_practice_attempt(
  actor uuid, course_ref text, task_ref text, run_ref uuid,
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
    perform pg_advisory_xact_lock_shared(hashtextextended('artifact-practice-bindings',0));
    perform from public.courses where id=course_ref for share;
    perform pg_advisory_xact_lock(hashtextextended('criterion-evidence:'||actor::text,0));
    perform pg_advisory_xact_lock(hashtextextended('personal-route:'||actor::text||':'||course_ref,0));
    perform pg_advisory_xact_lock(hashtextextended(
      actor::text||':'||course_ref||':'||public.capability_scope_key(original.edge_id,original.node_id)::text,0));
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
  if response_body->>'submissionMode' is distinct from 'conversation' then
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
    perform from public.courses c join public.practice_tasks(actor,course_ref) a on a.course_id=c.id
      where c.id=course_ref and a.id=task_ref and c.lifecycle='published';
    if not found then raise exception 'assignment_not_found' using errcode='P0002'; end if;
  end if;
  if existing.id is not null then
    perform from public.courses where id=course_ref and course_type='personal' for share;
    if found and not exists(select from public.owner_practice_context(actor,array[existing.id]) h
      where h.course_id=course_ref and h.assignment_id=task_ref and h.brief->'current'='true'::jsonb)
      then raise exception 'practice_terms_changed' using errcode='PT409'; end if;
    return query select existing.id,r.id,r.outcome,true from public.performance_results r
      where r.attempt_id=existing.id and r.user_id=actor and r.course_id=course_ref and r.assignment_id=task_ref
      order by r.version desc limit 1;
    return;
  end if;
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
    from public.practice_coverages(actor,course_ref) ac
    where ac.course_id=course_ref and ac.assignment_id=task_ref
    on conflict(user_id,node_id,event_type,source_entity_id) do nothing;
  end if;
  return query select saved_attempt,saved_result,decision,false;
end $$;
revoke all on function private.write_practice_attempt(uuid,text,text,uuid,text,jsonb,text,numeric,jsonb,text)
  from public,anon,authenticated,service_role;
grant execute on function private.write_practice_attempt(uuid,text,text,uuid,text,jsonb,text,numeric,jsonb,text)
  to service_role;

-- Rebind both BEGIN ATOMIC callers in place. Their existing grants, OIDs
-- and the checked_practice_receipt before/after guards stay in force.
create or replace function public.record_conversation_assignment_attempt(
  p_learner_user_id uuid,p_course_id text,p_assignment_id text,
  p_idempotency_key text,p_response jsonb,p_outcome text,p_score numeric,
  p_feedback jsonb,p_evaluator_kind text,p_revision text default null
) returns table(attempt_id uuid,result_id uuid,outcome text,duplicate boolean)
language sql volatile security invoker set search_path='' begin atomic
  select private.checked_practice_receipt(p_learner_user_id,p_course_id,p_assignment_id,null,
    p_idempotency_key,p_revision,null,null);
  select private.checked_practice_receipt(p_learner_user_id,p_course_id,p_assignment_id,null,
    p_idempotency_key,p_revision,saved.attempt_id,saved.duplicate),
    saved.result_id,saved.outcome,saved.duplicate
  from private.write_practice_attempt(p_learner_user_id,p_course_id,p_assignment_id,null,
    p_idempotency_key,p_response,p_outcome,p_score,p_feedback,p_evaluator_kind) saved;
end;

create or replace function public.record_conversation_action_assignment_attempt(
  p_user_id uuid,p_run_id uuid,
  p_idempotency_key text,p_response jsonb,p_outcome text,p_score numeric,
  p_feedback jsonb,p_evaluator_kind text,p_revision text default null
) returns table(attempt_id uuid,result_id uuid,outcome text,duplicate boolean)
language sql volatile security invoker set search_path='' begin atomic
  select private.checked_practice_receipt(p_user_id,null,null,p_run_id,
    p_idempotency_key,p_revision,null,null);
  select private.checked_practice_receipt(p_user_id,null,null,p_run_id,
    p_idempotency_key,p_revision,saved.attempt_id,saved.duplicate),
    saved.result_id,saved.outcome,saved.duplicate
  from private.write_practice_attempt(p_user_id,null,null,p_run_id,
    p_idempotency_key,p_response,p_outcome,p_score,p_feedback,p_evaluator_kind) saved;
end;

-- RESTRICT is intentional. Unexpected callers must stop the migration.
drop function public.record_action_assignment_attempt(uuid,uuid,text,jsonb,text,numeric,jsonb,text) restrict;
drop function public.record_assignment_attempt(uuid,text,text,text,jsonb,text,numeric,jsonb,text) restrict;
drop function private.write_practice_attempt(uuid,text,text,uuid,boolean,text,jsonb,text,numeric,jsonb,text) restrict;
notify pgrst, 'reload schema';
