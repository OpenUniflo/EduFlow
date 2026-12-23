-- Course reading updates cannot create a practice receipt, reopen an accepted
-- task or mark a run as submitted. Authenticated clients only read this table.
drop policy user_assignment_states_execution_insert on public.user_assignment_states;
drop policy user_assignment_states_execution_update on public.user_assignment_states;
revoke insert,update,truncate,references,trigger on public.user_assignment_states from authenticated,anon;

-- Serialize start, retry and withdrawal on the existing Attempt lock.
create function public.start_practice(p_actor uuid,p_course text,p_task text,p_repeat uuid default null)
returns void language plpgsql security definer set search_path='' as $$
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
        and b.assignment_id=p_task and b.attempt_number>a.attempt_number)
  )) then raise exception 'assignment_review_already_submitted' using errcode='23514'; end if;
  insert into public.user_assignment_states(user_id,course_id,assignment_id,status,progress,started_at,updated_at)
    values(p_actor,p_course,p_task,'started',1,now(),now())
  on conflict(user_id,course_id,assignment_id) do update set
    status='started',progress=1,started_at=coalesce(user_assignment_states.started_at,now()),
    submitted_at=null,accepted_at=null,updated_at=now()
  where user_assignment_states.status in ('not_started','accepted');
  perform public.start_assignment_learning_state(p_actor,p_course,p_task);
end $$;
revoke all on function public.start_practice(uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.start_practice(uuid,text,text,uuid) to service_role;

do $$
declare body text; marker text;
begin
  body:=pg_get_functiondef('public.record_conversation_assignment_attempt(uuid,text,text,text,jsonb,text,numeric,jsonb,text)'::regprocedure);
  marker:='  perform 1 from user_evidence_sources';
  if position(marker in body)=0 then raise exception 'Unexpected Attempt transaction'; end if;
  execute replace(body,marker,$guard$
  if exists(select from public.user_assignment_states where user_id=actor and course_id=p_course_id
     and assignment_id=p_assignment_id and status in ('submitted','accepted','completed')) then
    raise exception 'assignment_review_already_submitted' using errcode='23514';
  end if;
$guard$||marker);
  body:=pg_get_functiondef('public.withdraw_learning_attempt(uuid,uuid,text)'::regprocedure);
  marker:='  if attempt_record.withdrawn_at is not null then';
  if position(marker in body)=0 then raise exception 'Unexpected withdrawal transaction'; end if;
  execute replace(body,marker,$guard$
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text||':'||attempt_record.course_id||':'||attempt_record.assignment_id,0));
$guard$||marker);
end $$;
notify pgrst,'reload schema';
