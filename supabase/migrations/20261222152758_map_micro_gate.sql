-- Preserve the course route policy. Map sessions have no course or route IDs.
alter function public.assert_personal_route_micro_v2(uuid,text,text,uuid,text[])
  rename to assert_course_route_micro_v2;
create function public.assert_personal_route_micro_v2(
  p_user_id uuid,p_course_id text,p_node_id text,p_expected_version_id uuid,p_route_node_ids text[]
) returns void language plpgsql security invoker set search_path='' as $$
begin
  if p_course_id is not null then
    perform public.assert_course_route_micro_v2(p_user_id,p_course_id,p_node_id,p_expected_version_id,p_route_node_ids);
    return;
  end if;
  if p_user_id is null or not exists(select from public.knowledge_nodes where id=p_node_id and scope='global' and status='active')
    then raise insufficient_privilege; end if;
  if exists(select from public.knowledge_edges e
    join public.knowledge_nodes n on n.id=e.source_node_id
    where e.target_node_id=p_node_id and e.relation='prerequisite' and e.prerequisite_strength='hard'
      and e.lifecycle_status='active' and (n.scope='global' or (n.scope='user' and n.owner_id=p_user_id::text))
      and (n.status<>'active' or not exists(select from public.user_knowledge_states s
        where s.user_id=p_user_id and s.node_id=n.id and s.status in ('learned','practicing','mastered'))))
    then raise exception 'teaching_prerequisite_required' using errcode='42501'; end if;
end $$;
revoke all on function public.assert_personal_route_micro_v2(uuid,text,text,uuid,text[]) from public,anon,authenticated;
grant execute on function public.assert_personal_route_micro_v2(uuid,text,text,uuid,text[]) to service_role;

-- Even a direct first attempt, without starting or finishing, needs the same gate.
create function private.check_map_micro_attempt() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  perform public.assert_personal_route_micro_v2(new.user_id,null,new.knowledge_id,null,null);
  return new;
end $$;
revoke all on function private.check_map_micro_attempt() from public,anon,authenticated;
create trigger check_map_micro_attempt before insert on public.micro_step_attempts
  for each row when (new.course_id is null) execute function private.check_map_micro_attempt();
notify pgrst,'reload schema';
