-- Published private courses can reference published learning assets in their
-- declared reference course for knowledge actually present in their curriculum.
create view public.personal_course_micro_references with (security_invoker=true) as
select distinct target.id as course_id, target.owner_user_id, p.id, p.knowledge_id, p.required, p.revision
from public.courses target
join public.courses source on source.id=target.source_course_id and source.lifecycle='published' and source.course_type='standard'
join public.curriculum_coverages cv on cv.course_id=target.id
join public.micro_learning_paths p on p.course_id=source.id and p.knowledge_id=cv.node_id
where target.course_type='personal' and target.lifecycle='published' and p.status='published' and p.mode='learn'
  and (target.owner_user_id=auth.uid() or current_user in ('service_role','supabase_admin','postgres'));
revoke all on public.personal_course_micro_references from public,anon;
grant select on public.personal_course_micro_references to authenticated,service_role;

CREATE OR REPLACE FUNCTION public.start_micro_for_route_v2(p_user_id uuid, p_path_id text, p_context_course_id text, p_expected_version_id uuid, p_route_node_ids text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare p micro_learning_paths%rowtype; effective_course text; first_unit text; first_step text; progress user_micro_path_progress%rowtype;
begin
  select * into p from micro_learning_paths where id=p_path_id and status='published';
  if p.id is null then raise exception 'micro_path_not_found' using errcode='P0002'; end if;
  effective_course:=coalesce(p_context_course_id,p.course_id);
  if p.course_id is not null and p.course_id is distinct from effective_course and not exists (select 1 from public.personal_course_micro_references ref where ref.owner_user_id=p_user_id and ref.course_id=effective_course and ref.id=p_path_id) then raise exception 'micro_context_mismatch' using errcode='23514'; end if;
  if effective_course is null and p.scope<>'global' then raise exception 'standalone_path_unavailable' using errcode='42501'; end if;
  perform assert_personal_route_micro_v2(p_user_id,effective_course,p.knowledge_id,p_expected_version_id,p_route_node_ids);
  select id into first_unit from micro_units where path_id=p_path_id order by position,id limit 1;
  select id into first_step from micro_steps where unit_id=first_unit order by position,id limit 1;
  insert into user_micro_path_progress(user_id,path_id,status,current_unit_id,current_step_id,started_at,updated_at)
    values(p_user_id,p_path_id,'in_progress',first_unit,first_step,now(),now()) on conflict(user_id,path_id) do nothing;
  perform public.raise_user_knowledge_state(p_user_id,p.knowledge_id,'learning');
  if effective_course is not null then insert into user_course_states(user_id,course_id,is_active,updated_at) values(p_user_id,effective_course,true,now())
    on conflict(user_id,course_id) do update set is_active=true,updated_at=excluded.updated_at; end if;
  select * into progress from user_micro_path_progress where user_id=p_user_id and path_id=p_path_id;
  return to_jsonb(progress);
end $function$;

CREATE OR REPLACE FUNCTION public.record_micro_step_attempt_v2(p_user_id uuid, p_path_id text, p_unit_id text, p_step_id text, p_context_course_id text, p_key text, p_response jsonb, p_correct boolean, p_outcome text, p_step_hash text, p_duration integer, p_decision_id uuid, p_expected_step jsonb, p_route_node_ids text[], p_expected_version_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p micro_learning_paths%rowtype; s micro_steps%rowtype; previous micro_step_attempts%rowtype;
  attempt micro_step_attempts%rowtype; effective_course text; refs jsonb; next_number integer;
  completion jsonb; progress user_micro_path_progress%rowtype;
begin
  if p_user_id is null or not exists(select 1 from auth.users where id=p_user_id) then raise exception 'learner_not_found'; end if;
  -- Serialize per learner, including evidence sequence allocation, so historical cutoffs
  -- never acquire a late-committing observation with an earlier sequence.
  perform pg_advisory_xact_lock(hashtextextended('criterion-evidence:'||p_user_id::text,0));
  select * into p from micro_learning_paths where id=p_path_id and status='published' for share;
  select * into s from micro_steps where id=p_step_id and unit_id=p_unit_id for share;
  if p.id is null or s.id is null or not exists(select 1 from micro_units where id=p_unit_id and path_id=p_path_id) then raise exception 'micro_step_not_found'; end if;
  if p_expected_step is distinct from jsonb_build_object('interaction',s.interaction,'kind',s.kind,'revision',p.revision) then
    raise exception 'micro_content_changed' using errcode='40001';
  end if;
  if not exists(select 1 from knowledge_nodes where id=p.knowledge_id and status='active') then raise exception 'knowledge_unavailable'; end if;
  effective_course:=coalesce(p_context_course_id,p.course_id);
  if p.course_id is not null and p.course_id is distinct from effective_course and not exists (select 1 from public.personal_course_micro_references ref where ref.owner_user_id=p_user_id and ref.course_id=effective_course and ref.id=p_path_id) then raise exception 'micro_context_mismatch'; end if;
  if effective_course is not null then
    if not exists(select 1 from courses c where c.id=effective_course and c.lifecycle='published'
      and (c.course_type='standard' or c.owner_user_id=p_user_id)) then raise exception 'course_unavailable'; end if;
    perform assert_personal_route_micro_v2(p_user_id,effective_course,p.knowledge_id,p_expected_version_id,p_route_node_ids);
  elsif p.scope<>'global' then raise exception 'standalone_path_unavailable'; end if;
  select * into previous from micro_step_attempts where user_id=p_user_id and idempotency_key=p_key;
  if previous.id is not null then
    if previous.path_id<>p_path_id or previous.unit_id<>p_unit_id or previous.step_id<>p_step_id
      or previous.response is distinct from p_response
      or previous.course_id is distinct from p_context_course_id
      or previous.decision_id is distinct from p_decision_id then raise exception 'micro_idempotency_conflict' using errcode='23505'; end if;
    select to_jsonb(x) into completion from user_micro_path_progress x where x.user_id=p_user_id and x.path_id=p_path_id;
    return jsonb_build_object('attempt',to_jsonb(previous),'progress',completion,'duplicate',true);
  end if;
  if p_decision_id is not null and not exists(select 1 from navigation_decisions d where d.id=p_decision_id
    and d.user_id=p_user_id and d.course_id=effective_course
    and ((d.selected_action->>'kind'='micro' and d.selected_action->>'resourceId'=p_path_id
          and d.selected_action->>'knowledgeId'=p.knowledge_id)
      or exists (
        select 1 from jsonb_array_elements(d.personal_learning) as goal(plan)
        cross join lateral jsonb_array_elements(goal.plan->'current'->'activities') as option(activity)
        where goal.plan->'current'->>'nodeId'=p.knowledge_id and option.activity->>'pathId'=p_path_id
          and option.activity->'revision'=to_jsonb(p.revision)
      ))) then
    raise exception 'recommendation_action_mismatch' using errcode='42501';
  end if;
  -- An old/completed step is review, not a new formal observation.
  if exists(select 1 from user_micro_unit_progress u where u.user_id=p_user_id and u.unit_id=p_unit_id and u.completed_step_ids ? p_step_id) then
    select * into progress from user_micro_path_progress where user_id=p_user_id and path_id=p_path_id;
    return jsonb_build_object('attempt',null,'progress',to_jsonb(progress),'duplicate',true);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('criterionId',c.id,'version',c.version) order by c.id),'[]'::jsonb) into refs
    from micro_step_criteria m join mastery_criteria c on c.id=m.criterion_id and c.version=m.criterion_version
    where m.step_id=p_step_id and m.purpose='evidence' and c.status='active' and c.knowledge_id=p.knowledge_id
      and p_outcome in ('correct','incorrect');
  select coalesce(max(a.attempt_number),0)+1 into next_number from micro_step_attempts a where a.user_id=p_user_id and a.path_id=p_path_id and a.step_id=p_step_id;
  insert into micro_step_attempts(user_id,course_id,knowledge_id,path_id,unit_id,step_id,path_revision,step_hash,criterion_refs,
    interaction_type,attempt_number,idempotency_key,response,outcome,completion_accepted,client_duration_ms,decision_id)
  values(p_user_id,effective_course,p.knowledge_id,p_path_id,p_unit_id,p_step_id,p.revision,p_step_hash,refs,
    coalesce(s.interaction->>'type','instruction'),next_number,p_key,p_response,p_outcome,p_correct,p_duration,p_decision_id) returning * into attempt;
  if effective_course is not null then
    insert into user_course_states(user_id,course_id,is_active,updated_at) values(p_user_id,effective_course,true,now())
      on conflict(user_id,course_id) do update set is_active=true,updated_at=excluded.updated_at;
  end if;
  if p_correct then
    perform * from record_micro_step_completion_v2(p_user_id,p_path_id,p_unit_id,p_step_id,effective_course,p_route_node_ids,p_expected_version_id);
  end if;
  select to_jsonb(x) into completion from user_micro_path_progress x where x.user_id=p_user_id and x.path_id=p_path_id;
  return jsonb_build_object('attempt',to_jsonb(attempt),'progress',completion,'duplicate',false);
end $function$;

CREATE OR REPLACE FUNCTION public.record_micro_step_completion_v2(p_user_id uuid, p_path_id text, p_unit_id text, p_step_id text, p_context_course_id text, p_route_node_ids text[], p_expected_version_id uuid)
 RETURNS TABLE(path_completed boolean, current_unit_id text, current_step_id text, started_at timestamp with time zone, completed_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  path_record micro_learning_paths%rowtype; unit_record micro_units%rowtype;
  completed_ids jsonb; unit_done boolean; path_done boolean; now_at timestamptz:=now();
  next_step text; next_unit text; path_started timestamptz; path_finished timestamptz;
  effective_course text; required_learn_path boolean;
begin
  select * into path_record from micro_learning_paths where id=p_path_id and status='published';
  select * into unit_record from micro_units where id=p_unit_id and path_id=p_path_id;
  if path_record.id is null or unit_record.id is null or not exists(select 1 from micro_steps where id=p_step_id and unit_id=p_unit_id) then
    raise exception 'micro_step_not_found' using errcode='P0002';
  end if;
  if path_record.course_id is not null and p_context_course_id is not null and path_record.course_id<>p_context_course_id and not exists (select 1 from public.personal_course_micro_references ref where ref.owner_user_id=p_user_id and ref.course_id=p_context_course_id and ref.id=p_path_id) then raise exception 'micro_context_mismatch' using errcode='23514'; end if;
  effective_course:=coalesce(p_context_course_id,path_record.course_id);
  perform assert_personal_route_micro_v2(p_user_id,effective_course,path_record.knowledge_id,p_expected_version_id,p_route_node_ids);
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_path_id,0));
  select coalesce(progress.completed_step_ids,'[]'::jsonb) into completed_ids from user_micro_unit_progress progress where progress.user_id=p_user_id and progress.unit_id=p_unit_id;
  completed_ids:=coalesce(completed_ids,'[]'::jsonb);
  if not completed_ids ? p_step_id then completed_ids:=completed_ids || to_jsonb(p_step_id); end if;
  select count(*) > 0 and bool_and(completed_ids ? step.id) into unit_done from micro_steps step where step.unit_id=p_unit_id;
  select step.id into next_step from micro_steps step where step.unit_id=p_unit_id and not completed_ids ? step.id order by step.position,step.id limit 1;
  insert into user_micro_unit_progress(user_id,unit_id,path_id,status,current_step_id,completed_step_ids,started_at,completed_at,updated_at)
  values(p_user_id,p_unit_id,p_path_id,case when unit_done then 'completed' else 'in_progress' end,next_step,completed_ids,now_at,case when unit_done then now_at end,now_at)
  on conflict(user_id,unit_id) do update set status=excluded.status,current_step_id=excluded.current_step_id,completed_step_ids=excluded.completed_step_ids,
    started_at=coalesce(user_micro_unit_progress.started_at,excluded.started_at),completed_at=coalesce(user_micro_unit_progress.completed_at,excluded.completed_at),updated_at=excluded.updated_at;
  select count(*) > 0 and bool_and(coalesce(progress.status='completed',false)) into path_done
  from micro_units path_unit left join user_micro_unit_progress progress on progress.user_id=p_user_id and progress.unit_id=path_unit.id
  where path_unit.path_id=p_path_id and path_unit.required;
  select path_unit.id into next_unit from micro_units path_unit left join user_micro_unit_progress progress on progress.user_id=p_user_id and progress.unit_id=path_unit.id
  where path_unit.path_id=p_path_id and coalesce(progress.status,'not_started') <> 'completed' order by path_unit.position,path_unit.id limit 1;
  if next_step is null and next_unit is not null then select step.id into next_step from micro_steps step where step.unit_id=next_unit order by step.position,step.id limit 1; end if;
  select progress.started_at,progress.completed_at into path_started,path_finished from user_micro_path_progress progress where progress.user_id=p_user_id and progress.path_id=p_path_id;
  path_started:=coalesce(path_started,now_at); if path_done then path_finished:=coalesce(path_finished,now_at); else path_finished:=null; end if;
  insert into user_micro_path_progress(user_id,path_id,status,current_unit_id,current_step_id,started_at,completed_at,updated_at)
  values(p_user_id,p_path_id,case when path_done then 'completed' else 'in_progress' end,case when path_done then null else next_unit end,case when path_done then null else next_step end,path_started,path_finished,now_at)
  on conflict(user_id,path_id) do update set status=excluded.status,current_unit_id=excluded.current_unit_id,current_step_id=excluded.current_step_id,
    started_at=coalesce(user_micro_path_progress.started_at,excluded.started_at),completed_at=coalesce(user_micro_path_progress.completed_at,excluded.completed_at),updated_at=excluded.updated_at;
  -- Course-specific required Learn Path takes precedence; a published Global required
  -- Learn Path is the fallback only when that Course has no matching required path.
  required_learn_path:=exists(
    select 1 from micro_learning_paths path
    where path.id=p_path_id and path.status='published' and path.mode='learn' and path.required
      and (
        (path.course_id is not null and path.course_id=effective_course)
        or (path.course_id is null and path.scope='global' and (effective_course is null or not exists(
          select 1 from micro_learning_paths course_path
          where course_path.knowledge_id=path.knowledge_id and course_path.course_id=effective_course
            and course_path.mode='learn' and course_path.required and course_path.status='published'
        )))
      )
  );
  if path_done then
    perform public.raise_user_knowledge_state(p_user_id,path_record.knowledge_id,'learning');
    if path_record.mode='learn' and path_record.required then
      insert into knowledge_evidence(user_id,node_id,event_type,source_entity_id,outcome,context,occurred_at)
      values(p_user_id,path_record.knowledge_id,'micro_path_completed',p_path_id,'completed',jsonb_build_object('pathId',p_path_id,'courseId',effective_course),now_at)
      on conflict(user_id,node_id,event_type,source_entity_id) do nothing;
      if required_learn_path then
        perform public.raise_user_knowledge_state(p_user_id,path_record.knowledge_id,'learned');
      end if;
    end if;
  end if;
  path_completed:=path_done;current_unit_id:=case when path_done then null else next_unit end;current_step_id:=case when path_done then null else next_step end;
  started_at:=path_started;completed_at:=path_finished;updated_at:=now_at;return next;
end $function$;
