-- Freeze displayed offer, actual click, activity revision and (for a follow-up check) preceding activity.
alter table public.personal_learning_interactions
  add column surface text check (surface in ('personal_route','alternative_list','posttest','next_step')),
  add column displayed_paths text[], add column exposure_id uuid, add column parent_choice_id uuid, add column path_revision integer;
alter table public.micro_step_attempts
  add column choice_id uuid, add column visit_id uuid, add column hint_seen boolean,
  add column entry_source text check (entry_source in ('choice','navigation','direct_entry','capability_action'));
alter table public.learning_step_observations add column choice_id uuid;
create index learning_choice_attempts on public.micro_step_attempts(user_id,choice_id) where choice_id is not null;
create index learning_hint_history on public.learning_step_observations(user_id,path_id,path_revision,step_id,recorded_at) where kind='explanation';

create function public.validate_learning_choice(p_user uuid,p_course text,p_path text,p_revision integer,p_choice uuid)
returns uuid language plpgsql stable security invoker set search_path = '' as $$
declare result uuid;
begin
  if p_choice is null then return null; end if;
  select e.decision_id into result from public.personal_learning_interactions e
    join public.navigation_decisions d on d.id=e.decision_id and d.user_id=e.user_id
    where e.user_id=p_user and e.event_id=p_choice and e.event_type='opened' and e.exposure_id is not null
      and e.path_id=p_path and e.path_revision=p_revision and d.course_id=p_course;
  if result is null then raise exception 'invalid_learning_choice' using errcode='42501'; end if;
  return result;
end $$;

create function public.validate_learning_interaction_link() returns trigger
language plpgsql security invoker set search_path='' as $$
declare d public.navigation_decisions; path public.micro_learning_paths; goal jsonb; option jsonb;
begin
  if new.surface is null then return new; end if; -- older clients remain readable and unattributed
  select * into strict d from public.navigation_decisions where user_id=new.user_id and id=new.decision_id;
  select g into goal from jsonb_array_elements(d.personal_learning) g
    where g->>'assignmentId' is not distinct from new.goal_assignment_id;
  if new.event_type='shown' then
    if new.surface='next_step' then
      new.displayed_paths:=array[d.selected_action->>'resourceId'];
    else
      select coalesce(array_agg(a->>'pathId' order by n),'{}') into new.displayed_paths
        from jsonb_array_elements(goal->'current'->'activities') with ordinality as choices(a,n)
        where case new.surface
          when 'posttest' then a->>'pathId'=(select c->>'pathId' from jsonb_array_elements(goal->'current'->'activities') c
            where c->>'purpose'='check' and c->>'alignment' is null limit 1)
          when 'alternative_list' then a->>'purpose'<>'check' and a->>'pathId'<>goal->'current'->'recommended'->>'pathId'
          else a->>'purpose'='check' or a->>'pathId'=goal->'current'->'recommended'->>'pathId'
        end;
    end if;
    if new.exposure_id is not null or new.parent_choice_id is not null then raise exception 'invalid_exposure' using errcode='42501'; end if;
    return new;
  end if;
  if not exists(select from public.personal_learning_interactions shown
    where shown.user_id=new.user_id and shown.event_id=new.exposure_id and shown.decision_id=d.id
      and new.path_id=any(shown.displayed_paths) and shown.event_type='shown' and shown.surface=new.surface and shown.goal_assignment_id is not distinct from new.goal_assignment_id)
    then raise exception 'exposure_mismatch' using errcode='42501'; end if;
  select * into strict path from public.micro_learning_paths where id=new.path_id and status='published';
  new.path_revision:=path.revision;
  if new.surface='next_step' then
    if not coalesce(d.selected_action->>'kind'='micro' and d.selected_action->>'resourceId'=path.id
      and d.selected_action->>'knowledgeId'=path.knowledge_id,false) or new.parent_choice_id is not null then
      raise exception 'navigation_option_mismatch' using errcode='42501'; end if;
    new.selection_source:='recommended';
  else
    select a into option from jsonb_array_elements(goal->'current'->'activities') a
      where a->>'pathId'=path.id and a->'revision'=to_jsonb(path.revision) and goal->'current'->>'nodeId'=path.knowledge_id;
    if option is null then raise exception 'personal_option_mismatch' using errcode='42501'; end if;
    if (new.surface='posttest') <> (new.parent_choice_id is not null) then
      raise exception 'posttest_parent_mismatch' using errcode='42501';
    end if;
    if new.parent_choice_id is not null and (option->>'purpose'<>'check' or option->>'alignment' is not null or not exists(
      select from public.personal_learning_interactions parent
        join public.micro_step_attempts actual on actual.user_id=parent.user_id and actual.choice_id=parent.event_id
        where parent.user_id=new.user_id and parent.event_id=new.parent_choice_id and parent.decision_id=d.id
          and parent.surface in ('personal_route','alternative_list') and parent.event_type='opened' and parent.path_id<>path.id
          and parent.goal_assignment_id is not distinct from new.goal_assignment_id
          and actual.completion_accepted and exists(
            select 1 from public.user_micro_path_progress progress where progress.user_id=parent.user_id
              and progress.path_id=parent.path_id and progress.status='completed' and progress.completed_at>=parent.occurred_at
          ) and exists(select from jsonb_array_elements(goal->'current'->'activities') a
            where a->>'pathId'=parent.path_id and a->>'purpose'<>'check' and a->>'alignment' is null)
    )) then raise exception 'invalid_posttest_source' using errcode='42501'; end if;
    new.selection_source:=case when goal->'current'->'recommended'->>'pathId'=path.id then 'recommended'
      when option->>'purpose'='check' then 'direct_check' else 'alternative' end;
  end if;
  return new;
end $$;
create trigger validate_learning_interaction_link before insert on public.personal_learning_interactions
  for each row execute function public.validate_learning_interaction_link();

create function public.validate_observation_choice() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  perform public.validate_learning_choice(new.user_id,new.course_id,new.path_id,new.path_revision,new.choice_id);
  return new;
end $$;
create trigger validate_observation_choice before insert on public.learning_step_observations
  for each row when(new.choice_id is not null) execute function public.validate_observation_choice();

-- Same validation, grading, attempt numbering and completion transaction used by existing clients.
create function public.record_micro_step_with_visit(
  p_user_id uuid,p_path_id text,p_unit_id text,p_step_id text,p_context_course_id text,p_key text,
  p_response jsonb,p_correct boolean,p_outcome text,p_step_hash text,p_duration integer,p_decision_id uuid,
  p_expected_step jsonb,p_route_node_ids text[],p_expected_version_id uuid,p_run_id uuid,
  p_visit_id uuid,p_choice_id uuid,p_hint_seen boolean
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb; saved public.micro_step_attempts; linked uuid;
begin
  linked:=public.validate_learning_choice(p_user_id,p_context_course_id,p_path_id,(p_expected_step->>'revision')::integer,p_choice_id);
  if linked is not null and linked is distinct from p_decision_id then raise exception 'attempt_decision_mismatch' using errcode='42501'; end if;
  if p_run_id is null then
    result:=public.record_micro_step_attempt_v2(p_user_id,p_path_id,p_unit_id,p_step_id,p_context_course_id,p_key,
      p_response,p_correct,p_outcome,p_step_hash,p_duration,p_decision_id,p_expected_step,p_route_node_ids,p_expected_version_id);
  else
    result:=public.record_action_micro_step(p_user_id,p_path_id,p_unit_id,p_step_id,p_context_course_id,p_key,
      p_response,p_correct,p_outcome,p_step_hash,p_duration,p_decision_id,p_expected_step,p_route_node_ids,p_expected_version_id,p_run_id);
  end if;
  if result->'attempt'->>'id' is null then return result; end if;
  select * into strict saved from public.micro_step_attempts where id=(result->'attempt'->>'id')::uuid and user_id=p_user_id;
  if (result->>'duplicate')::boolean then
    if saved.visit_id is distinct from p_visit_id or saved.choice_id is distinct from p_choice_id then
      raise exception 'visit_idempotency_conflict' using errcode='23505'; end if;
  else
    update public.micro_step_attempts set visit_id=p_visit_id,choice_id=p_choice_id,hint_seen=p_hint_seen,
      entry_source=case when p_choice_id is not null then 'choice' when p_run_id is not null then 'capability_action'
        when p_decision_id is not null then 'navigation' else 'direct_entry' end where id=saved.id;
  end if;
  return result;
end $$;

revoke all on function public.validate_learning_choice(uuid,text,text,integer,uuid), public.validate_learning_interaction_link(),
  public.validate_observation_choice(), public.record_micro_step_with_visit(uuid,text,text,text,text,text,jsonb,boolean,text,text,integer,uuid,jsonb,text[],uuid,uuid,uuid,uuid,boolean)
  from public,anon,authenticated;
grant execute on function public.validate_learning_choice(uuid,text,text,integer,uuid), public.record_micro_step_with_visit(uuid,text,text,text,text,text,jsonb,boolean,text,text,integer,uuid,jsonb,text[],uuid,uuid,uuid,uuid,boolean) to service_role;

-- Preserve all older record shapes; add joinable, consent-window-scoped lineage records.
alter function public.research_export_rows(uuid,timestamptz,text) rename to research_export_rows_v2;
create function public.research_export_rows(v_learner uuid,v_cutoff timestamptz,v_study_key text)
returns setof jsonb language plpgsql stable security invoker set search_path='' as $$
declare since_at timestamptz;
begin
  since_at:=public.learning_research_window(v_learner,v_cutoff,v_study_key);
  return query select * from public.research_export_rows_v2(v_learner,v_cutoff,v_study_key);
  return query select jsonb_build_object('recordType','activityOffer','schemaVersion',3,'event',e.event_id,
    'at',e.occurred_at,'kind',e.event_type,'decision',e.decision_id,'course',d.course_id,'goalAssignment',e.goal_assignment_id,
    'surface',e.surface,'displayedPaths',e.displayed_paths,'criterion',g->'current'->>'criterionId','criterionVersion',g->'current'->'version','choiceSource',e.selection_source,'exposure',e.exposure_id,'parentChoice',e.parent_choice_id,
    'path',e.path_id,'revision',e.path_revision)
    from public.personal_learning_interactions e join public.navigation_decisions d on d.id=e.decision_id and d.user_id=e.user_id
    left join lateral (select v as g from jsonb_array_elements(d.personal_learning) v
      where v->>'assignmentId' is not distinct from e.goal_assignment_id and e.surface<>'next_step' limit 1) scope on true
    where e.user_id=v_learner and e.surface is not null and e.occurred_at between since_at and v_cutoff order by e.occurred_at,e.event_id;
  return query select jsonb_build_object('recordType','attemptLineage','schemaVersion',3,'sequence',a.sequence,
    'at',a.occurred_at,'choice',a.choice_id,'decision',a.decision_id,'visit',a.visit_id,'source',a.entry_source,
    'hintSeen',a.hint_seen,'unassistedFirstCheck',a.assessment_context='independent' and a.attempt_number=1
      and a.hint_seen is false and a.outcome in ('correct','incorrect') and not exists(
        select from public.learning_step_observations o where o.user_id=a.user_id and o.path_id=a.path_id
          and o.step_id=a.step_id and o.path_revision=a.path_revision and o.kind='explanation'
          and o.recorded_at<=v_cutoff and (o.recorded_at<=a.occurred_at or (o.client_at<=a.occurred_at and o.visit_id=a.visit_id))))
    from public.micro_step_attempts a where a.user_id=v_learner and a.visit_id is not null and a.occurred_at between since_at and v_cutoff order by a.sequence;
  return query select jsonb_build_object('recordType','observationLineage','schemaVersion',3,'event',o.event_id,'at',o.recorded_at,
    'visit',o.visit_id,'ordinal',o.ordinal,'choice',o.choice_id) from public.learning_step_observations o where o.user_id=v_learner
    and o.choice_id is not null and o.recorded_at between since_at and v_cutoff order by o.recorded_at,o.event_id;
end $$;
revoke all on function public.research_export_rows(uuid,timestamptz,text) from public,anon,authenticated;
grant execute on function public.research_export_rows(uuid,timestamptz,text) to service_role;
