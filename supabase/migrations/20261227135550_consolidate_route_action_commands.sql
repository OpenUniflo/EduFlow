-- A non-executable historical snapshot is still readable. It may not replace
-- a formal version that still has a selected or in-progress executor.
do $$
declare
  body text:=pg_get_functiondef('public.adopt_personal_course_route(uuid,text,uuid,text,text[],text[],jsonb,text,uuid)'::regprocedure);
  mark text:='  if p_snapshot?''executionSteps'' then';
begin
  if array_length(string_to_array(body,mark),1) is distinct from 2 then
    raise exception 'Unexpected adoption contract'; end if;
  execute replace(body,mark,$gate$
  if exists(select from edge_action_runs running
      where running.user_id=p_user_id and running.course_id=p_course_id
        and running.status in ('selected','in_progress')
        and (jsonb_typeof(p_snapshot->'executionSteps') is distinct from 'array'
          or p_snapshot->>'valid' is distinct from 'true'
          or (running.execution_snapshot->>'targetId')=any(p_exclude_node_ids)
          or (running.execution_snapshot->>'sourceId')=any(p_exclude_node_ids)
          or not exists(
            select from knowledge_edge_actions a join course_action_bindings b on b.action_id=a.id and b.id=running.binding_id
            where a.id=running.action_id and a.status='active' and b.course_id=p_course_id and b.available
              and a.node_id is not distinct from running.node_id and a.edge_id is not distinct from running.edge_id
              and b.assignment_id is not distinct from running.assignment_id and b.micro_path_id is not distinct from running.micro_path_id
              and a.updated_at=(running.execution_snapshot#>>'{action,updated_at}')::timestamptz
              and b.updated_at=(running.execution_snapshot#>>'{binding,updated_at}')::timestamptz))) then
    raise exception 'Active Action conflicts with Route adjustment' using errcode='PT409'; end if;
$gate$||mark);
end $$;

CREATE OR REPLACE FUNCTION public.assert_route_action_choice(p_user_id uuid, p_course_id text, p_action_id uuid, p_expected_version_id uuid, p_retained boolean, p_run_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v public.personal_course_route_versions;
  a public.knowledge_edge_actions;
  e public.knowledge_edges;
  active public.edge_action_runs;
  frontier_step jsonb; key jsonb; repeated boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('criterion-evidence:'||p_user_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended('personal-route:'||p_user_id::text||':'||p_course_id,0));
  select versions.* into v from public.personal_course_routes r
    join public.personal_course_route_versions versions on versions.id=r.active_version_id
    where r.user_id=p_user_id and r.course_id=p_course_id;
  if v.id is null then raise exception 'Route unavailable' using errcode='PT409'; end if;
  select * into a from public.knowledge_edge_actions where id=p_action_id and status='active' for share;
  if a.id is null then raise exception 'Action unavailable' using errcode='23514'; end if;
  select * into e from public.knowledge_edges where id=a.edge_id and lifecycle_status='active';
  key:=public.capability_scope_key(a.edge_id,a.node_id);
  if a.node_id is not null then
    if not public.is_capability_action_root(a.node_id,p_user_id)
      or not coalesce(v.snapshot->'selectedNodeIds' ? a.node_id,false) or a.node_id=any(v.exclude_node_ids)
      then raise exception 'Node Action requires a real formal Route root' using errcode='23514'; end if;
  elsif e.id is null or e.source_node_id=any(v.exclude_node_ids) or e.target_node_id=any(v.exclude_node_ids)
    then raise exception 'Action excluded from route' using errcode='23514'; end if;
  if not p_retained and v.id is distinct from p_expected_version_id then
    raise exception 'Route version changed' using errcode='PT409'; end if;

  -- A retained practice has two version facts: the selection's immutable
  -- source and the current authority for the requested operation.
  if p_run_id is not null and a.type='practice_task' then
    select r.* into active from public.edge_action_runs r
      join public.courses c on c.id=r.course_id and c.lifecycle='published'
        and (c.course_type='standard' or c.owner_user_id=p_user_id)
      join public.course_action_bindings b on b.id=r.binding_id and b.course_id=r.course_id
        and b.action_id=a.id and b.available and b.assignment_id=r.assignment_id and b.micro_path_id is null
      join public.personal_course_route_versions origin
        on origin.id::text=r.execution_snapshot->>'routeVersionId' and origin.route_id=v.route_id
        and origin.course_id=r.course_id and origin.user_id=r.user_id
        and origin.version_number<=v.version_number
      where r.id=p_run_id and r.user_id=p_user_id and r.course_id=p_course_id
        and r.action_id=a.id and r.node_id is not distinct from a.node_id and r.edge_id is not distinct from a.edge_id and r.execution_version=2
        and r.status in ('selected','in_progress') and r.micro_path_id is null
        and v.id=p_expected_version_id and (r.status='selected' or r.started_at is not null)
        and r.execution_snapshot?'sourceId' and r.execution_snapshot->>'sourceId' is not distinct from e.source_node_id
        and r.execution_snapshot->>'targetId'=coalesce(a.node_id,e.target_node_id)
        and origin.snapshot->>'valid'='true' and v.snapshot->>'valid'='true'
        and jsonb_typeof(origin.snapshot->'executionSteps')='array'
        and jsonb_typeof(v.snapshot->'executionSteps')='array'
        and (case when r.execution_snapshot->>'repeatedFromRunId' is not null then exists(
          select from public.edge_action_runs prior where prior.id::text=r.execution_snapshot->>'repeatedFromRunId'
            and prior.user_id=r.user_id and prior.course_id=r.course_id and prior.action_id=r.action_id
            and public.capability_scope_key(prior.edge_id,prior.node_id)=key and prior.status='completed')
        else exists(
          select from jsonb_array_elements(origin.snapshot->'executionSteps') step
          where public.route_step_scope_key(step)=key and step->>'actionId'=a.id::text
            and (a.node_id is not null or (step->>'sourceNodeId'=e.source_node_id and step->>'targetNodeId'=e.target_node_id)))
        end)
        and r.execution_snapshot#>>'{action,id}'=a.id::text
        and (r.execution_snapshot#>>'{action,updated_at}')::timestamptz=a.updated_at
        and r.execution_snapshot#>>'{binding,id}'=b.id::text
        and r.execution_snapshot#>>'{binding,assignment_id}'=b.assignment_id
        and (r.execution_snapshot#>>'{binding,updated_at}')::timestamptz=b.updated_at
      for share of r,c,b;
    if not found then raise exception 'Practice execution changed' using errcode='PT409'; end if;
  end if;
  if v.snapshot?'executionSteps' then
    repeated:=exists(select from public.edge_action_runs done where done.user_id=p_user_id
      and done.course_id=p_course_id and done.status='completed' and done.action_id=a.id
      and public.capability_scope_key(done.edge_id,done.node_id)=key);
    if p_retained and repeated and (active.id is null or active.execution_snapshot->>'repeatedFromRunId' is not null)
      then return v.id; end if;
    if coalesce(v.snapshot->>'valid','false')<>'true' or not exists(
      select from jsonb_array_elements(v.snapshot->'executionSteps') step
      where public.route_step_scope_key(step)=key and step->>'actionId'=a.id::text
        and (a.node_id is not null or (step->>'sourceNodeId'=e.source_node_id and step->>'targetNodeId'=e.target_node_id)))
      then raise exception 'Action not selected in formal route' using errcode='23514'; end if;
    if repeated then raise exception 'Completed Step requires explicit Repeat' using errcode='PT409'; end if;
    select step into frontier_step from jsonb_array_elements(v.snapshot->'executionSteps') steps(step)
      where public.route_step_scope_key(step)=key and not exists(
        select from public.edge_action_runs done where done.user_id=p_user_id and done.course_id=p_course_id
          and done.status='completed' and public.capability_scope_key(done.edge_id,done.node_id)=key
          and done.action_id::text=step->>'actionId')
      order by (step->>'order')::int limit 1;
    if frontier_step is null or frontier_step->>'actionId'<>a.id::text
      then raise exception 'Same scope earlier Action required' using errcode='PT409'; end if;
    if a.node_id is null and not(e.source_node_id=any(public.route_execution_reachable_nodes(p_user_id,p_course_id)))
      then raise exception 'Source execution reachability required' using errcode='23514'; end if;
    if a.node_id is not null and exists(select from public.user_knowledge_states
      where user_id=p_user_id and node_id=a.node_id and status in ('learned','practicing','mastered'))
      and (p_retained and active.status='in_progress' and active.started_at is not null) is not true
      then raise exception 'Acquired Node is satisfied; no ordinary execution required' using errcode='PT409'; end if;
  elsif a.node_id is not null then
    raise exception 'Node Action requires formal execution Step' using errcode='23514';
  end if;
  return v.id;
end $function$;

-- Keep the v3 choice, execution snapshot and provenance in a single mutation.
drop function public.select_route_action_v3(uuid,text,uuid,uuid,timestamptz,timestamptz,uuid,uuid,uuid) restrict;
CREATE FUNCTION public.select_route_action_v3(p_user_id uuid, p_course_id text, p_action_id uuid, p_selection_key uuid, p_action_version timestamp with time zone, p_binding_version timestamp with time zone, p_expected_version_id uuid, p_expected_active_run_id uuid DEFAULT NULL::uuid, p_repeat_run_id uuid DEFAULT NULL::uuid,
  p_expected_active_status text default null, p_expected_active_at timestamptz default null)
returns public.edge_action_runs
language plpgsql security invoker set search_path=''
as $$
declare
  r public.edge_action_runs;
  active_run public.edge_action_runs;
  a public.knowledge_edge_actions;
  b public.course_action_bindings;
  e public.knowledge_edges;
  version_id uuid;
begin
  perform pg_advisory_xact_lock_shared(hashtextextended('artifact-practice-bindings',0));
  perform from public.courses where id=p_course_id for share;
  perform pg_advisory_xact_lock(hashtextextended('criterion-evidence:'||p_user_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended('personal-route:'||p_user_id::text||':'||p_course_id,0));

  -- Adopting another route or replacing a selected run never reassigns its original key.
  select * into r from public.edge_action_runs where user_id=p_user_id and selection_key=p_selection_key;
  if found then
    if r.action_id is distinct from p_action_id or r.course_id is distinct from p_course_id or r.execution_version<>2
      or r.execution_snapshot->>'routeVersionId' is distinct from p_expected_version_id::text
      or r.execution_snapshot->>'repeatedFromRunId' is distinct from p_repeat_run_id::text
      or (r.execution_snapshot?'switchedFromRunId' and (
          r.execution_snapshot->>'switchedFromRunId' is distinct from p_expected_active_run_id::text
          or r.execution_snapshot->>'switchedFromStatus' is distinct from p_expected_active_status
          or (r.execution_snapshot->>'switchedFromUpdatedAt')::timestamptz is distinct from p_expected_active_at)) then
      raise exception 'Selection key conflict' using errcode='23514';
    end if;
    return r;
  end if;
  if not exists(select from public.courses where id=p_course_id and lifecycle='published'
      and (course_type='standard' or owner_user_id=p_user_id)) then
    raise exception 'Course unavailable' using errcode='P0002';
  end if;
  select * into a from public.knowledge_edge_actions where id=p_action_id and status='active' for share;
  if not found or a.updated_at is distinct from p_action_version then
    raise exception 'Action changed' using errcode='PT409';
  end if;
  if p_repeat_run_id is not null and not exists(select from public.edge_action_runs old
    where old.id=p_repeat_run_id and old.user_id=p_user_id and old.course_id=p_course_id
      and old.action_id=p_action_id and old.edge_id is not distinct from a.edge_id
      and old.node_id is not distinct from a.node_id and old.status='completed') then
    raise exception 'Repeated execution unavailable' using errcode='P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text||':'||p_course_id||':'||
      public.capability_scope_key(a.edge_id,a.node_id)::text,0));
  if a.node_id is null then
    select * into e from public.knowledge_edges where id=a.edge_id and lifecycle_status='active' for share;
    if not found or e.relation not in ('prerequisite','enables') or (select count(*) from public.knowledge_nodes
      where id in (e.source_node_id,e.target_node_id) and scope='global' and status='active')<>2 then
      raise exception 'Edge unavailable' using errcode='23514';
    end if;
  end if;
  select * into b from public.course_action_bindings where course_id=p_course_id and action_id=p_action_id for share;
  if not found or not b.available or b.updated_at is distinct from p_binding_version then
    raise exception 'Execution binding changed' using errcode='PT409';
  end if;
  if (a.type='micro_learning' and (b.micro_path_id is null or b.assignment_id is not null))
    or (a.type='practice_task' and (b.assignment_id is null or b.micro_path_id is not null)) then
    raise exception 'Explicit action executor required' using errcode='23514';
  end if;

  select * into active_run from public.edge_action_runs where user_id=p_user_id and course_id=p_course_id
    and edge_id is not distinct from a.edge_id and node_id is not distinct from a.node_id
    and status in ('selected','in_progress') for update;
  if p_expected_active_run_id is not null and active_run.id is distinct from p_expected_active_run_id then
    raise exception 'Confirmed action changed' using errcode='PT409';
  end if;
  if active_run.action_id=a.id and active_run.execution_version=2
    and active_run.binding_id=b.id and active_run.assignment_id is not distinct from b.assignment_id
    and active_run.micro_path_id is not distinct from b.micro_path_id
    and (active_run.execution_snapshot#>>'{action,updated_at}')::timestamptz=a.updated_at
    and (active_run.execution_snapshot#>>'{binding,updated_at}')::timestamptz=b.updated_at then
    -- Re-opening a retained selection never creates another selection key.
    if active_run.execution_snapshot->>'repeatedFromRunId' is distinct from p_repeat_run_id::text then
      raise exception 'Repeat source changed' using errcode='PT409'; end if;
    version_id:=public.assert_route_action_choice(p_user_id,p_course_id,p_action_id,p_expected_version_id,
      active_run.status='in_progress' or p_repeat_run_id is not null, active_run.id);
    if version_id is distinct from p_expected_version_id then
      raise exception 'Route version changed' using errcode='PT409'; end if;
    perform public.require_action_execution_conditions(p_user_id,p_course_id,a.id,b.id,active_run.id);
    return active_run;
  end if;
  version_id:=public.assert_route_action_choice(p_user_id,p_course_id,p_action_id,p_expected_version_id,p_repeat_run_id is not null);
  if version_id is distinct from p_expected_version_id then
    raise exception 'Route version changed' using errcode='PT409'; end if;
  perform public.require_action_execution_conditions(p_user_id,p_course_id,a.id,b.id);
  if active_run.id is not null then
    if active_run.id is distinct from p_expected_active_run_id or active_run.status is distinct from p_expected_active_status
      or active_run.updated_at is distinct from p_expected_active_at then
      raise exception 'Confirm current active action before switching' using errcode='PT409';
    end if;
    update public.edge_action_runs set status='cancelled',updated_at=now() where id=active_run.id;
  end if;
  insert into public.edge_action_runs(user_id,course_id,action_id,edge_id,node_id,binding_id,status,selection_key,
      execution_version,assignment_id,micro_path_id,execution_snapshot)
  values(p_user_id,p_course_id,a.id,a.edge_id,a.node_id,b.id,'selected',p_selection_key,2,b.assignment_id,
    b.micro_path_id,jsonb_build_object('action',to_jsonb(a),'binding',to_jsonb(b),
      'sourceId',e.source_node_id,'targetId',coalesce(a.node_id,e.target_node_id),
      'repeatedFromRunId',p_repeat_run_id,'routeVersionId',version_id,
      'switchedFromRunId',active_run.id,'switchedFromStatus',active_run.status,'switchedFromUpdatedAt',active_run.updated_at))
  returning * into r;
  return r;
end $$;

revoke all on function public.select_route_action_v3(uuid,text,uuid,uuid,timestamptz,timestamptz,uuid,uuid,uuid,text,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.select_route_action_v3(uuid,text,uuid,uuid,timestamptz,timestamptz,uuid,uuid,uuid,text,timestamptz) to service_role;

-- Only start_practice supplies an assignment. No service role USAGE on private.
create function private.transition_authorized_action(
  p_user_id uuid,p_run_id uuid,p_operation text,p_expected_version_id uuid,p_assignment text,
  out applied public.edge_action_runs,out first_start boolean
)
returns record
language plpgsql security invoker set search_path=''
as $$
declare r public.edge_action_runs; retained boolean;
begin
  first_start:=false;
  perform pg_advisory_xact_lock_shared(hashtextextended('artifact-practice-bindings',0));
  perform from public.courses c join public.edge_action_runs execution on execution.course_id=c.id
    where execution.id=p_run_id and execution.user_id=p_user_id for share of c;
  select * into r from public.edge_action_runs where id=p_run_id and user_id=p_user_id;
  if not found then raise exception 'Run unavailable' using errcode='P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended('criterion-evidence:'||p_user_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended('personal-route:'||p_user_id::text||':'||r.course_id,0));
  select * into r from public.edge_action_runs where id=p_run_id and user_id=p_user_id for update;
  if not found then raise exception 'Run unavailable' using errcode='P0002'; end if;
  if p_operation='sync-micro' and p_assignment is null then
    if r.execution_version=2 then applied:=public.sync_action_micro_run(p_user_id,p_run_id);return; end if;
    if r.status='completed' then applied:=r;return; end if;
    raise exception 'Micro is not running' using errcode='23514';
  end if;
  if p_operation is distinct from 'start' or r.status='cancelled' then
    raise exception 'Action transition unavailable' using errcode='23514';
  end if;
  if r.execution_version<>2 or r.assignment_id is distinct from p_assignment
    or (p_assignment is null)=(r.micro_path_id is null) then
    raise exception 'Practice requires an authorized start' using errcode='PT409';
  end if;
  if r.status in ('selected','in_progress') then
    retained:=r.status='in_progress' or exists(select from public.edge_action_runs old
      where old.id::text=r.execution_snapshot->>'repeatedFromRunId' and old.user_id=p_user_id
        and old.course_id=r.course_id and old.action_id=r.action_id
        and old.edge_id is not distinct from r.edge_id and old.node_id is not distinct from r.node_id
        and old.status='completed');
    if public.assert_route_action_choice(p_user_id,r.course_id,r.action_id,p_expected_version_id,retained,r.id)
       is distinct from p_expected_version_id then
      raise exception 'Route version changed' using errcode='PT409'; end if;
  end if;
  perform public.require_action_execution_conditions(p_user_id,r.course_id,r.action_id,r.binding_id,r.id);
  if not exists(select from public.knowledge_edge_actions a
    join public.course_action_bindings b on b.id=r.binding_id and b.action_id=a.id and b.course_id=r.course_id
    left join public.knowledge_edges e on e.id=a.edge_id
    where a.id=r.action_id and a.status='active' and b.available
      and a.edge_id is not distinct from r.edge_id and a.node_id is not distinct from r.node_id
      and a.updated_at=(r.execution_snapshot#>>'{action,updated_at}')::timestamptz
      and b.updated_at=(r.execution_snapshot#>>'{binding,updated_at}')::timestamptz
      and b.assignment_id is not distinct from r.assignment_id and b.micro_path_id is not distinct from r.micro_path_id
      and ((a.node_id is not null and public.is_capability_action_root(a.node_id,p_user_id)
          and a.node_id=r.execution_snapshot->>'targetId' and r.execution_snapshot->>'sourceId' is null)
        or (a.node_id is null and e.lifecycle_status='active' and e.relation in ('prerequisite','enables')
          and e.source_node_id=r.execution_snapshot->>'sourceId' and e.target_node_id=r.execution_snapshot->>'targetId'
          and (select count(*) from public.knowledge_nodes where id in (e.source_node_id,e.target_node_id)
            and status='active' and scope='global')=2))
  ) then raise exception 'Execution snapshot changed' using errcode='PT409'; end if;
  if r.status in ('in_progress','completed') then applied:=r;return; end if;
  if r.status<>'selected' then raise exception 'Action no longer selected' using errcode='23514'; end if;
  update public.edge_action_runs set status='in_progress',started_at=now(),updated_at=now()
    where id=r.id returning * into applied;
  first_start:=true;
end $$;
revoke all on function private.transition_authorized_action(uuid,uuid,text,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function private.transition_authorized_action(uuid,uuid,text,uuid,text) to service_role;

CREATE OR REPLACE FUNCTION public.transition_route_action_v3(p_user_id uuid, p_run_id uuid, p_operation text, p_expected_version_id uuid DEFAULT NULL::uuid)
returns public.edge_action_runs
language sql security invoker set search_path=''
begin atomic
  select (t.applied).* from private.transition_authorized_action(p_user_id,p_run_id,p_operation,p_expected_version_id,null) t;
end;

do $$
declare
  body text:=pg_get_functiondef('public.start_practice(uuid, text, text, uuid, text, uuid, uuid)'::regprocedure);
  prior text;
  replacement text;
begin
  for prior,replacement in values
    ('execution public.edge_action_runs;', 'execution public.edge_action_runs; change record;'),
    (' and r.execution_snapshot->>''routeVersionId''=p_route::text',''),
    ('execution:=public.transition_route_action_v3(p_actor,p_run,''start'',p_route);',
      $new$select * into strict change from private.transition_authorized_action(p_actor,p_run,'start',p_route,p_task);
    execution:=change.applied;$new$),
    ('or execution.execution_snapshot->>''routeVersionId'' is distinct from p_route::text',''),
    ('perform private.assert_practice_start_scope(p_actor,p_course,p_task,p_revision,null);',
      $new$perform private.assert_practice_start_scope(p_actor,p_course,p_task,p_revision,null);
  if p_run is not null then
    if not change.first_start then return execution; end if;
  end if;$new$)
  loop
    if array_length(string_to_array(body,prior),1) is distinct from 2 then
      raise exception 'Unexpected practice start contract at %',prior; end if;
    body:=replace(body,prior,replacement);
  end loop;
  execute body;
end $$;

drop function public.select_edge_action_v2(uuid, text, uuid, uuid, timestamp with time zone, timestamp with time zone, uuid, uuid) restrict;
drop function public.select_edge_action(uuid, text, uuid, uuid, timestamp with time zone, timestamp with time zone, text) restrict;
drop function public.transition_edge_action_run_v2(uuid, uuid, text) restrict;
drop function public.transition_edge_action_run(uuid, uuid, text, uuid) restrict;
drop function public.is_capability_action_root(text) restrict;
drop function public.platform_input_availability(uuid, text, text) restrict;
drop function public.require_action_source(uuid, text) restrict;

notify pgrst, 'reload schema';
