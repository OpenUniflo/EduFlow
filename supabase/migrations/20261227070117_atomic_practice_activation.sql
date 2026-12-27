-- Practice activation and its first course edition pin must commit together
-- with the practice/Action. The server supplies the version it authorized.
-- An older client omitting the version cannot select a new edition by default.
create function private.assert_practice_start_scope(
  p_actor uuid,p_course text,p_task text,p_revision text,p_review_key text
) returns void language plpgsql security definer set search_path='' as $$
declare
  prior public.learning_attempts; course public.courses; issued text; original jsonb; prerequisites text[];
begin
  if p_actor is null then raise insufficient_privilege; end if;
  if nullif(btrim(p_revision),'') is null then
    raise exception 'practice_terms_changed' using errcode='PT409';
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('artifact-practice-bindings',0));
  select * into course from public.courses c where c.id=p_course
    and c.lifecycle='published' and not c.class_scoped
    and (c.course_type='standard' or (c.course_type='personal' and c.owner_user_id=p_actor))
    for share;
  if not found then raise insufficient_privilege; end if;

  select e.revision,e.content into issued,original
    from public.platform_course_editions(p_actor,array[p_course]) e;
  if found then
    if p_revision is distinct from issued
      or original#>>'{courses,id}' is distinct from p_course
      or original#>>'{courses,revision}' is distinct from issued
      or jsonb_typeof(original->'course_assignments') is distinct from 'array'
      or jsonb_typeof(original->'assignment_coverages') is distinct from 'array'
      or jsonb_typeof(original->'assignment_dependencies') is distinct from 'array'
    then raise exception 'practice_terms_changed' using errcode='PT409'; end if;
  else
    if course.revision is distinct from p_revision or exists(
      select from private.platform_enrollments a where a.student_id=p_actor and a.course_id=p_course
    ) then raise exception 'practice_terms_changed' using errcode='PT409'; end if;
    perform from public.course_assignments t where t.id=p_task and t.course_id=p_course for share;
    if not found then raise exception 'practice_terms_changed' using errcode='PT409'; end if;
  end if;
  if (select count(*) from public.practice_tasks(p_actor,p_course) t
      where t.id=p_task and t.course_id=p_course)<>1 then
    raise exception 'practice_terms_changed' using errcode='PT409';
  end if;

  -- Keep the receipt writer's own key/response comparison. Do not retry
  -- withdrawn work or attribute a new task's request to an earlier edition.
  if p_review_key is not null then
    select * into prior from public.learning_attempts a where a.user_id=p_actor
      and a.course_id=p_course and a.assignment_id=p_task and a.idempotency_key=p_review_key;
    if found then
      if prior.withdrawn_at is not null then raise exception 'attempt_withdrawn' using errcode='PT409'; end if;
      if prior.action_run_id is not null then
        raise exception 'idempotency_key_reused_with_different_response' using errcode='23505';
      end if;
      if (course.course_type='personal' and private.personal_attempt_current(prior.id) is not true)
        or (course.course_type='standard' and not exists(
          select from private.platform_attempt_terms t where t.attempt_id=prior.id and t.course_revision=p_revision
        ))
      then raise exception 'practice_terms_changed' using errcode='PT409'; end if;
      return;
    end if;
    if exists(select from public.user_assignment_states s where s.user_id=p_actor and s.course_id=p_course
        and s.assignment_id=p_task and s.status in ('submitted','accepted'))
    then raise exception 'assignment_review_already_submitted' using errcode='23514'; end if;
  end if;

  -- Personal tasks already use lock_personal_practice for an exact match.
  -- A standard task's prerequisites belong to the learner's chosen edition.
  if course.course_type='standard' then
    select array_agg(distinct d.source_assignment_id) into prerequisites from (
      select live.source_assignment_id from public.assignment_dependencies live
        where original is null and live.course_id=p_course and live.target_assignment_id=p_task and live.strength='hard'
      union all
      select frozen->>'source_assignment_id' from jsonb_array_elements(original->'assignment_dependencies') frozen
        where frozen->>'course_id'=p_course and frozen->>'target_assignment_id'=p_task and frozen->>'strength'='hard'
    ) d;
    if prerequisites is not null then
      perform from public.user_assignment_states s
        where s.user_id=p_actor and s.course_id=p_course and s.assignment_id=any(prerequisites)
        order by s.assignment_id for share;
      if exists(
        select from unnest(prerequisites) expected(id)
        where not exists(select from public.learner_practice_facts(p_actor,array[p_course]) proof
          where proof.course_id=p_course and proof.assignment_id=expected.id and proof.revision=p_revision
            and proof.matched and proof.attempt_present and proof.result_outcome='passed' and proof.state_status='accepted'
            and (proof.task_term is null or proof.task_term in ('accepted','submitted'))
            and (proof.attempt_term is null or proof.attempt_term in ('accepted','submitted'))
            and (proof.task_term is null or proof.attempt_term is null or proof.task_term=proof.attempt_term)
            and (proof.task_term is not null or proof.attempt_term is not null or proof.original_platform))
      ) then raise exception 'Assignment dependency required' using errcode='23514'; end if;
    end if;
  end if;
end $$;
revoke all on function private.assert_practice_start_scope(uuid,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function private.assert_practice_start_scope(uuid,text,text,text,text) to service_role;

-- Keep the previous task state, reissue and repeat checks. A route start
-- must not create an ordinary assignment state, even for the same task.
drop function public.start_practice(uuid,text,text,uuid);
create function public.start_practice(
  p_actor uuid,p_course text,p_task text,p_repeat uuid default null,
  p_revision text default null,p_run uuid default null,p_route uuid default null
) returns public.edge_action_runs language plpgsql security definer set search_path='' as $$
declare
  state text; fingerprint bytea; fresh boolean:=false; issued text; execution public.edge_action_runs;
begin
  if p_run is not null then
    if p_route is null or p_repeat is not null or not exists(
      select from public.edge_action_runs r where r.id=p_run and r.user_id=p_actor and r.course_id=p_course
        and r.assignment_id=p_task and r.execution_version=2 and r.micro_path_id is null
        and r.status in ('selected','in_progress') and r.execution_snapshot->>'routeVersionId'=p_route::text
    ) then raise exception 'Practice execution changed' using errcode='PT409'; end if;
    -- The existing transition owns the evidence -> route -> run lock order.
    -- Even a retained/repeated edge must still be on the supplied route.
    execution:=public.transition_route_action_v3(p_actor,p_run,'start',p_route);
    if execution.status is distinct from 'in_progress' or execution.user_id is distinct from p_actor
      or execution.course_id is distinct from p_course or execution.assignment_id is distinct from p_task
      or execution.execution_snapshot->>'routeVersionId' is distinct from p_route::text
      or not exists(select from public.personal_course_routes r
        where r.user_id=p_actor and r.course_id=p_course and r.active_version_id=p_route)
    then raise exception 'Practice execution changed' using errcode='PT409'; end if;
  else
    if p_route is not null then raise exception 'Practice execution changed' using errcode='PT409'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_actor::text||':'||p_course||':'||p_task,0));
  end if;
  perform private.assert_practice_start_scope(p_actor,p_course,p_task,p_revision,null);
  if p_run is null then
    if p_repeat is not null and p_repeat is distinct from (
      select a.id from public.learning_attempts a where a.user_id=p_actor and a.course_id=p_course
        and a.assignment_id=p_task and a.action_run_id is null and a.withdrawn_at is null
        order by a.attempt_number desc limit 1
    ) then raise exception 'repeat_attempt_conflict' using errcode='PT409'; end if;
    fingerprint:=private.lock_personal_practice(p_actor,p_course,p_task,true);
    select status into state from public.user_assignment_states where user_id=p_actor and course_id=p_course
      and assignment_id=p_task for update;
    if fingerprint is not null then
      select p.state_status into issued from public.learner_practice_facts(p_actor,array[p_course]) p
        where p.assignment_id=p_task;
      fresh:=coalesce(issued in ('reissued','unverified_start'),false);
      if fresh then state:='not_started'; end if;
      if state='needs_revision' and not exists(select from public.learner_practice_facts(p_actor,array[p_course]) p
        where p.assignment_id=p_task and p.matched and p.result_outcome='failed')
        then raise exception 'practice_terms_changed' using errcode='PT409'; end if;
    end if;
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
  end if;

  insert into public.user_course_states(user_id,course_id,is_active,updated_at)
    values(p_actor,p_course,true,now())
    on conflict(user_id,course_id) do update set is_active=true,updated_at=now()
    where not user_course_states.is_active;

  if p_run is null then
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
      status='started',progress=1,started_at=case when fresh then now() else coalesce(user_assignment_states.started_at,now()) end,
      submitted_at=null,accepted_at=null,updated_at=now()
    where fresh or user_assignment_states.status in ('not_started','accepted');
    if fingerprint is not null then
      insert into private.personal_practice_starts(user_id,course_id,assignment_id,task_digest)
        values(p_actor,p_course,p_task,fingerprint)
        on conflict(user_id,course_id,assignment_id) do update set task_digest=excluded.task_digest
        where personal_practice_starts.task_digest is distinct from excluded.task_digest;
    end if;
  end if;
  perform public.start_assignment_learning_state(p_actor,p_course,p_task);
  return execution;
end $$;
revoke all on function public.start_practice(uuid,text,text,uuid,text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.start_practice(uuid,text,text,uuid,text,uuid,uuid) to service_role;
-- Only the authenticated start transaction may call the knowledge policy.
revoke execute on function public.start_assignment_learning_state(uuid,text,text) from service_role;

-- A local browser start does not activate a course. Only a new, accepted
-- request for review can restore inactive membership. A replay stays read-only.
drop function public.record_browser_assignment_review(uuid,text,text,text,jsonb);
create function public.record_browser_assignment_review(
  p_learner_user_id uuid,p_course_id text,p_assignment_id text,
  p_idempotency_key text,p_response jsonb,p_revision text default null
) returns table(attempt_id uuid,result_id uuid,outcome text,duplicate boolean)
-- Resolve the private guard at definition time. The caller still uses its
-- existing table and command permissions and needs no private schema access.
language sql security invoker set search_path='' begin atomic
  select pg_advisory_xact_lock(hashtextextended(
    p_learner_user_id::text || ':' || p_course_id || ':' || p_assignment_id, 0
  ));
  select private.assert_practice_start_scope(
    p_learner_user_id,p_course_id,p_assignment_id,p_revision,p_idempotency_key
  );
  insert into public.user_course_states(user_id,course_id,is_active,updated_at)
    select p_learner_user_id,p_course_id,true,now() where not exists(
      select from public.learning_attempts a where a.user_id=p_learner_user_id and a.course_id=p_course_id
        and a.assignment_id=p_assignment_id and a.idempotency_key=p_idempotency_key
    )
    on conflict(user_id,course_id) do update set is_active=true,updated_at=now()
    where not user_course_states.is_active;
  select * from public.record_conversation_assignment_attempt(
    p_learner_user_id,p_course_id,p_assignment_id,p_idempotency_key,p_response,
    'pending',null,jsonb_build_object('message','已提交，等待老师审查。'),'manual'
  );
end;
revoke all on function public.record_browser_assignment_review(uuid,text,text,text,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.record_browser_assignment_review(uuid,text,text,text,jsonb,text) to service_role;
notify pgrst,'reload schema';
