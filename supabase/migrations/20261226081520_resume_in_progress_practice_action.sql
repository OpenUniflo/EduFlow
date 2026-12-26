-- Starting a practice can raise a Node to practicing. This satisfies the
-- ordinary selection frontier, but does not finish the run which caused it.
-- Pass an actual locked run from transition/submission only. Older callers,
-- a new selection and p_retained alone cannot claim this continuation.
create function public.assert_route_action_choice(
  p_user_id uuid,p_course_id text,p_action_id uuid,p_expected_version_id uuid,p_retained boolean,p_run_id uuid
) returns uuid language plpgsql security invoker set search_path='' as $$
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

  if p_run_id is not null and a.node_id is not null and a.type='practice_task' then
    select r.* into active from public.edge_action_runs r
      join public.courses c on c.id=r.course_id and c.lifecycle='published'
        and (c.course_type='standard' or c.owner_user_id=p_user_id)
      join public.course_action_bindings b on b.id=r.binding_id and b.course_id=r.course_id
        and b.action_id=a.id and b.available and b.assignment_id=r.assignment_id and b.micro_path_id is null
      where r.id=p_run_id and r.user_id=p_user_id and r.course_id=p_course_id
        and r.action_id=a.id and r.node_id=a.node_id and r.edge_id is null and r.execution_version=2
        and r.status in ('selected','in_progress') and r.micro_path_id is null
        and r.execution_snapshot->>'routeVersionId'=v.id::text and v.id=p_expected_version_id
        and r.execution_snapshot->'sourceId'='null'::jsonb and r.execution_snapshot->>'targetId'=a.node_id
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
    if p_retained and repeated then return v.id; end if;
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
end $$;

create or replace function public.assert_route_action_choice(
  p_user_id uuid,p_course_id text,p_action_id uuid,p_expected_version_id uuid,p_retained boolean default false
) returns uuid language sql security invoker set search_path='' as $$
  select public.assert_route_action_choice(p_user_id,p_course_id,p_action_id,p_expected_version_id,p_retained,null)
$$;

-- Keep all resource, dependency, course exclusion, snapshot and idempotency
-- checks in the existing transactions. Both submit protocols use the same run.
do $$
declare body text; target regprocedure; original text; replacement text;
begin
  body:=pg_get_functiondef('public.require_action_execution_conditions(uuid,text,uuid,uuid)'::regprocedure);
  original:='where user_id=p_user_id and course_id=p_course_id),true);';
  if position(original in body)=0 or position('p_binding_id uuid)' in body)=0 then
    raise exception 'Unexpected Action eligibility contract'; end if;
  body:=replace(body,'p_binding_id uuid)','p_binding_id uuid, p_run_id uuid)');
  execute replace(body,original,'where user_id=p_user_id and course_id=p_course_id),true,p_run_id);');

  foreach target in array array[
    'public.transition_route_action_v3(uuid,uuid,text,uuid)'::regprocedure,
    'public.transition_edge_action_run_v2(uuid,uuid,text)'::regprocedure,
    'public.record_action_assignment_attempt(uuid,uuid,text,jsonb,text,numeric,jsonb,text)'::regprocedure,
    'public.record_conversation_action_assignment_attempt(uuid,uuid,text,jsonb,text,numeric,jsonb,text)'::regprocedure
  ] loop
    body:=pg_get_functiondef(target);
    if target='public.transition_route_action_v3(uuid,uuid,text,uuid)'::regprocedure then
      original:='assert_route_action_choice(p_user_id,r.course_id,r.action_id,p_expected_version_id,retained)';
      replacement:='assert_route_action_choice(p_user_id,r.course_id,r.action_id,p_expected_version_id,retained,r.id)';
    else
      original:='require_action_execution_conditions(p_user_id,r.course_id,r.action_id,r.binding_id)';
      replacement:='require_action_execution_conditions(p_user_id,r.course_id,r.action_id,r.binding_id,r.id)';
    end if;
    if position(original in body)=0 or position('for update' in body)=0 then
      raise exception 'Unexpected Action execution transaction %',target; end if;
    execute replace(body,original,replacement);
  end loop;
end $$;

create or replace function public.require_action_execution_conditions(
  p_user_id uuid,p_course_id text,p_action_id uuid,p_binding_id uuid
) returns void language sql security invoker set search_path='' as $$
  select public.require_action_execution_conditions(p_user_id,p_course_id,p_action_id,p_binding_id,null)
$$;
revoke all on function public.assert_route_action_choice(uuid,text,uuid,uuid,boolean,uuid),
  public.require_action_execution_conditions(uuid,text,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.assert_route_action_choice(uuid,text,uuid,uuid,boolean,uuid),
  public.require_action_execution_conditions(uuid,text,uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
