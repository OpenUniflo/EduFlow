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
        or exists(select 1 from public.personal_course_micro_references ref where ref.owner_user_id=p_user_id and ref.course_id=effective_course and ref.id=path.id)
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

-- Recover progress already recorded under a private course context.
select public.raise_user_knowledge_state(ref.owner_user_id,ref.knowledge_id,'learned')
from public.personal_course_micro_references ref
join public.user_micro_path_progress progress on progress.user_id=ref.owner_user_id and progress.path_id=ref.id and progress.status='completed'
where ref.required and exists (
  select 1 from public.knowledge_evidence e where e.user_id=ref.owner_user_id and e.node_id=ref.knowledge_id
  and e.event_type='micro_path_completed' and e.source_entity_id=ref.id and e.context->>'courseId'=ref.course_id
);
