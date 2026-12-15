-- A defined course can teach a shared concept without inheriting a prerequisite
-- from another course's syllabus. The graph relation remains visible and other
-- courses keep the same authority when no exclusion has been approved.
alter table public.knowledge_edges
  add column teaching_excluded_course_ids text[] not null default '{}',
  add constraint knowledge_edges_teaching_exclusions_apply_to_hard_prerequisites
    check (array_position(teaching_excluded_course_ids, null) is null and
      (cardinality(teaching_excluded_course_ids) = 0 or
        (relation = 'prerequisite' and prerequisite_strength = 'hard')));

CREATE OR REPLACE FUNCTION public.assert_personal_route_micro_v2(p_user_id uuid, p_course_id text, p_node_id text, p_expected_version_id uuid, p_route_node_ids text[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v personal_course_route_versions%rowtype; active_run edge_action_runs;
begin
  if p_course_id is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('personal-route:'||p_user_id::text||':'||p_course_id,0));
  select versions.* into v from personal_course_routes r join personal_course_route_versions versions on versions.id=r.active_version_id
    where r.user_id=p_user_id and r.course_id=p_course_id;
  if v.id is null or v.id is distinct from p_expected_version_id then raise exception 'route_version_conflict' using errcode='PT409'; end if;
  if not exists(select 1 from courses where id=p_course_id and lifecycle='published' and (course_type='standard' or owner_user_id=p_user_id)) then raise exception 'course_unavailable' using errcode='42501'; end if;
  if not coalesce(p_node_id=any(p_route_node_ids),false) or v.exclude_node_ids && p_route_node_ids then raise exception 'knowledge_not_in_route' using errcode='42501'; end if;
  if not exists(select 1 from knowledge_nodes where id=p_node_id and status='active' and (scope='global' or (scope='user' and owner_id=p_user_id::text))) then raise exception 'knowledge_unavailable' using errcode='42501'; end if;
  if v.snapshot?'executionSteps' then
    for active_run in select r.* from edge_action_runs r join micro_learning_paths path on path.id=r.micro_path_id where r.user_id=p_user_id and r.course_id=p_course_id and r.execution_version=2 and r.status='in_progress' and path.status='published' and path.knowledge_id=p_node_id and r.execution_snapshot->>'targetId'=p_node_id loop
      -- Exact submitting Run was checked by record_action_micro_step. Another
      -- same-target independent Run must not veto its valid teaching gate.
      begin
        perform require_action_execution_conditions(p_user_id,p_course_id,active_run.action_id,active_run.binding_id);
        return;
      exception when sqlstate 'PT409' or check_violation or no_data_found then
        continue;
      end;
    end loop;
  end if;
  if not exists(select 1 from user_knowledge_states where user_id=p_user_id and node_id=p_node_id and status in ('learned','practicing','mastered')) and exists(
    select 1 from knowledge_edges e join knowledge_nodes source on source.id=e.source_node_id
    where e.target_node_id=p_node_id and e.relation='prerequisite' and e.prerequisite_strength='hard' and e.lifecycle_status='active'
      and not(p_course_id=any(e.teaching_excluded_course_ids))
      and (source.scope='global' or (source.scope='user' and source.owner_id=p_user_id::text))
      and (source.status<>'active' or e.source_node_id=any(v.exclude_node_ids) or not coalesce(e.source_node_id=any(p_route_node_ids),false)
        or not exists(select 1 from user_knowledge_states s where s.user_id=p_user_id and s.node_id=e.source_node_id and s.status in ('learned','practicing','mastered')))
  ) then raise exception 'teaching_prerequisite_required' using errcode='42501'; end if;
end $function$;
CREATE OR REPLACE FUNCTION public.require_action_execution_conditions(p_user_id uuid, p_course_id text, p_action_id uuid, p_binding_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare a knowledge_edge_actions; b course_action_bindings; e knowledge_edges; reachable text[]; target_id text;
begin
  select * into a from knowledge_edge_actions where id=p_action_id and status='active' for share;
  if not found then raise exception 'Action unavailable' using errcode='23514'; end if;
  select * into e from knowledge_edges where id=a.edge_id and lifecycle_status='active' and not(p_course_id=any(teaching_excluded_course_ids)) for share;
  if a.node_id is null and e.id is null then raise exception 'Edge unavailable' using errcode='23514';end if;
  target_id:=coalesce(a.node_id,e.target_node_id);
  select * into b from course_action_bindings where id=p_binding_id and course_id=p_course_id and action_id=p_action_id and available for share;
  if not found then raise exception 'Executor unavailable' using errcode='23514'; end if;
  perform assert_route_action_choice(p_user_id,p_course_id,p_action_id,(select active_version_id from personal_course_routes where user_id=p_user_id and course_id=p_course_id),true);
  reachable:=route_execution_reachable_nodes(p_user_id,p_course_id);
  if a.node_id is null and not(e.source_node_id=any(reachable)) then raise exception 'Source execution reachability required' using errcode='23514';end if;
  if exists(select 1 from unnest(a.required_capability_ids) required(node_id) where not(required.node_id=any(reachable))) then raise exception 'Execution capability missing' using errcode='23514'; end if;
  if exists(select 1 from unnest(a.resource_requirements) required(resource_key) where not exists(select 1 from jsonb_array_elements(coalesce(b.resources,'[]')) resource where resource->>'key'=required.resource_key and resource->>'available'='true' and length(trim(resource->>'reference'))>0)) then raise exception 'Execution resource missing' using errcode='23514'; end if;
  -- Legacy node-only routes retain their existing teaching gate. Formal Route
  -- Actions gate by their own source/local order; hard conjunction gates reachability.
  if not exists(select 1 from personal_course_routes route join personal_course_route_versions version on version.id=route.active_version_id where route.user_id=p_user_id and route.course_id=p_course_id and version.snapshot?'executionSteps')
    and not(target_id=any(reachable)) and exists(select 1 from knowledge_edges hard where hard.target_node_id=target_id and hard.relation='prerequisite' and hard.prerequisite_strength='hard' and hard.lifecycle_status='active' and not(p_course_id=any(hard.teaching_excluded_course_ids)) and not(hard.source_node_id=any(reachable))) then raise exception 'Target hard prerequisite required' using errcode='23514';end if;
  if a.type='micro_learning' and not exists(select 1 from micro_learning_paths p where p.id=b.micro_path_id and p.knowledge_id=target_id and p.status='published' and p.mode='learn' and (p.course_id is null or p.course_id=p_course_id)) then raise exception 'Explicit Micro target required' using errcode='23514';end if;
  if a.type='practice_task' then
    if not exists(select 1 from course_assignments where course_id=p_course_id and id=b.assignment_id and mode<>'workflow' and coalesce(experience->>'type','answer')<>'workflow') then raise exception 'Assignment executor unsupported' using errcode='23514'; end if;
    if b.assignment_id is null or not exists(select 1 from assignment_coverages where course_id=p_course_id and assignment_id=b.assignment_id and node_id=target_id) then raise exception 'Assignment coverage required' using errcode='23514'; end if;
    if exists(select 1 from assignment_coverages c left join knowledge_nodes n on n.id=c.node_id
      where c.course_id=p_course_id and c.assignment_id=b.assignment_id and (n.id is null or n.status<>'active' or not(n.scope='global' or (n.scope='user' and n.owner_id=p_user_id::text))
        or (c.node_id<>target_id and not(c.node_id=any(reachable))))) then raise exception 'Assignment Knowledge readiness required' using errcode='23514'; end if;
    if exists(select 1 from assignment_dependencies d where d.course_id=p_course_id and d.target_assignment_id=b.assignment_id and d.strength='hard'
      and not exists(select 1 from user_assignment_states s where s.user_id=p_user_id and s.course_id=p_course_id and s.assignment_id=d.source_assignment_id and s.status='accepted')) then raise exception 'Assignment dependency required' using errcode='23514'; end if;
  end if;
end $function$;
CREATE OR REPLACE FUNCTION public.route_execution_reachable_nodes(p_user_id uuid, p_course_id text)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare v personal_course_route_versions; step jsonb; reachable text[]; changed boolean;
begin
 select coalesce(array_agg(s.node_id order by s.node_id),'{}') into reachable from user_knowledge_states s join knowledge_nodes n on n.id=s.node_id where s.user_id=p_user_id and s.status in ('learned','practicing','mastered') and n.status='active' and (n.scope='global' or (n.scope='user' and n.owner_id=p_user_id::text));
 select versions.* into v from personal_course_routes r join personal_course_route_versions versions on versions.id=r.active_version_id where r.user_id=p_user_id and r.course_id=p_course_id;
 if v.id is null or coalesce(v.snapshot->>'valid','false')<>'true' or not(v.snapshot?'executionSteps') then return reachable;end if;
 changed:=true;
 while changed loop
  changed:=false;
  for step in select value from jsonb_array_elements(v.snapshot->'executionSteps') order by (value->>'order')::int loop
   if step->>'scope'='node' then
    if not((step->>'nodeId')=any(reachable)) and is_capability_action_root(step->>'nodeId',p_user_id) and coalesce(v.snapshot->'selectedNodeIds' ? (step->>'nodeId'),false)
      and not exists(select 1 from jsonb_array_elements(v.snapshot->'executionSteps') selected where route_step_scope_key(selected)=route_step_scope_key(step) and not exists(select 1 from edge_action_runs done where done.user_id=p_user_id and done.course_id=p_course_id and done.status='completed' and done.node_id=step->>'nodeId' and done.edge_id is null and done.action_id::text=selected->>'actionId')) then
      reachable:=array_append(reachable,step->>'nodeId');changed:=true;
    end if;
    continue;
   end if;
   -- New in-scope hard facts cannot be bypassed by a stale selected group.
   if exists(select 1 from knowledge_edges hard where hard.target_node_id=step->>'targetNodeId' and hard.relation='prerequisite' and hard.prerequisite_strength='hard' and hard.lifecycle_status='active' and not(p_course_id=any(hard.teaching_excluded_course_ids)) and exists(select 1 from knowledge_nodes source where source.id=hard.source_node_id and (source.scope='global' or (source.scope='user' and source.owner_id=p_user_id::text)))
     and (coalesce(v.snapshot->'selectedNodeIds' ? hard.source_node_id,false) or exists(select 1 from jsonb_array_elements(v.snapshot->'executionSteps') member where hard.source_node_id in(member->>'sourceNodeId',member->>'targetNodeId',member->>'nodeId')))
     and not exists(select 1 from jsonb_array_elements(v.snapshot->'executionSteps') selected where selected->>'edgeId'=hard.id)) then continue;end if;
   if (step->>'targetNodeId')=any(reachable) or not((step->>'sourceNodeId')=any(reachable)) then continue;end if;
   if not exists(select 1 from knowledge_edges e join knowledge_nodes source on source.id=e.source_node_id join knowledge_nodes target on target.id=e.target_node_id where e.id=step->>'edgeId' and e.source_node_id=step->>'sourceNodeId' and e.target_node_id=step->>'targetNodeId' and e.lifecycle_status='active' and e.relation in ('prerequisite','enables') and not(p_course_id=any(e.teaching_excluded_course_ids)) and source.status='active' and target.status='active') then continue;end if;
   if exists(select 1 from jsonb_array_elements(v.snapshot->'executionSteps') selected where selected->>'edgeId'=step->>'edgeId' and not exists(select 1 from edge_action_runs done where done.user_id=p_user_id and done.course_id=p_course_id and done.status='completed' and done.edge_id=selected->>'edgeId' and done.action_id::text=selected->>'actionId')) then continue;end if;
   -- Selected hard incoming groups form the target conjunction. Optional/enables
   -- groups do not gate an independent incoming group's own execution.
   if exists(select 1 from jsonb_array_elements(v.snapshot->'executionSteps') incoming
     left join knowledge_edges hard on hard.id=incoming->>'edgeId'
     where (hard.id is null or not(p_course_id=any(hard.teaching_excluded_course_ids)))
     and incoming->>'targetNodeId'=step->>'targetNodeId'
     and ((hard.relation='prerequisite' and hard.prerequisite_strength='hard') or exists(select 1 from jsonb_array_elements(coalesce(v.snapshot->'prerequisiteEdges','[]')) frozen where frozen->>'id'=incoming->>'edgeId' and frozen->>'strength'='hard'))
     and (hard.id is null or hard.relation<>'prerequisite' or hard.prerequisite_strength is distinct from 'hard'
       or hard.lifecycle_status<>'active' or hard.source_node_id<>incoming->>'sourceNodeId' or hard.target_node_id<>incoming->>'targetNodeId' or not(hard.source_node_id=any(reachable))
       or not exists(select 1 from knowledge_nodes n where n.id=hard.source_node_id and n.status='active')
       or not exists(select 1 from edge_action_runs done where done.user_id=p_user_id and done.course_id=p_course_id and done.status='completed' and done.edge_id=incoming->>'edgeId' and done.action_id::text=incoming->>'actionId'))) then continue;end if;
   reachable:=array_append(reachable,step->>'targetNodeId');changed:=true;
  end loop;
 end loop;
 return array(select distinct id from unnest(reachable) id order by id);
end $function$;
