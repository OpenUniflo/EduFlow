-- Both readers compare the frozen version, content and assessment rules.
create or replace view private.issued_micro_step_status as
  select f.*, coalesce(p.status='published' and p.mode='learn' and (
      (f.source_course_id is null and p.scope='global' and p.course_id is null)
      or (p.scope='course' and p.course_id=f.source_course_id and ((c.lifecycle='published' and not c.class_scoped) or (c.class_scoped and c.lifecycle<>'archived'))))
       and p.knowledge_id=f.node_id and p.revision=f.path_revision
      and v.content_digest=f.content_digest and v.rule_digest=f.rule_digest,false) as available
  from private.class_micro_steps f
  join public.knowledge_nodes n on n.id=f.node_id and (n.scope='global' or (n.scope='user' and f.source_course_id=f.course_id)) and n.status='active'
  left join public.courses c on c.id=f.source_course_id
  left join public.micro_learning_paths p on p.id=f.path_id
  left join private.micro_step_versions v on v.path_id=f.path_id and v.unit_id=f.unit_id and v.step_id=f.step_id;

-- Only expose an exact frozen path. The containing class draft stays private.
create function private.class_micro_access(p_student uuid,p_course text,p_path text,p_node text,p_access uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(
    select 1 from public.class_course_access a
    join public.teaching_class_members m on (m.class_id,m.student_id)=(a.class_id,a.student_id)
    join public.courses c on c.id=a.course_id and c.class_scoped and c.lifecycle<>'archived'
    join private.issued_micro_step_status s on (s.course_id,s.revision)=(a.course_id,a.revision)
    where a.student_id=p_student and a.course_id=p_course and s.source_course_id=p_course
      and s.path_id=p_path and s.node_id=p_node and (p_access is null or a.id=p_access)
    group by a.id having bool_and(s.available)
  )
$$;
revoke all on function private.class_micro_access from public,anon,authenticated,service_role;
create function private.class_micro_visible(p_course text,p_path text,p_node text)
returns boolean language sql stable security definer set search_path='' as $$
  select private.class_micro_access(auth.uid(),p_course,p_path,p_node,null)
$$;
revoke all on function private.class_micro_visible from public,anon,authenticated,service_role;
grant execute on function private.class_micro_visible to authenticated;
create policy issued_class_micro_read on public.micro_learning_paths for select to authenticated
  using (status='published' and scope='course' and private.class_micro_visible(course_id,id,knowledge_id));

-- Keep the existing write path. Lock the same grant and membership used by
-- the handler when evaluating the prerequisites for this exact edition.
create function public.assert_micro_context(p_student uuid,p_course text,p_node text,p_version uuid,p_nodes text[],p_path text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.courses where id=p_course and class_scoped) then
    perform 1 from public.class_course_access a join public.teaching_class_members m
      on (m.class_id,m.student_id)=(a.class_id,a.student_id)
      where a.id=p_version and a.student_id=p_student and a.course_id=p_course for share of a,m;
    if not found or not coalesce(p_node=any(p_nodes),false)
      or not private.class_micro_access(p_student,p_course,p_path,p_node,p_version)
      then raise insufficient_privilege; end if;
    return;
  end if;
  perform public.assert_personal_route_micro_v2(p_student,p_course,p_node,p_version,p_nodes);
end $$;
revoke all on function public.assert_micro_context from public,anon,authenticated;
grant execute on function public.assert_micro_context to service_role;

do $$
declare fn text; src text; edited text;
begin
  foreach fn in array array['start_micro_for_route_v2','record_micro_step_attempt_v2','record_micro_step_completion_v2'] loop
    select pg_get_functiondef(oid) into strict src from pg_proc
      where pronamespace='public'::regnamespace and proname=fn;
    edited:=replace(replace(src,'perform assert_personal_route_micro_v2(', 'perform public.assert_micro_context('),
      'p_expected_version_id,p_route_node_ids);','p_expected_version_id,p_route_node_ids,p_path_id);');
    if edited=src or position('public.assert_micro_context(' in edited)=0 then raise exception 'Unexpected function %',fn; end if;
    edited:=replace(edited,'c.id=effective_course and c.lifecycle=''published''',
      'c.id=effective_course and (c.lifecycle=''published'' or (c.class_scoped and c.lifecycle<>''archived''))');
    edited:=regexp_replace(edited,'if effective_course is not null then([[:space:]]+)insert into user_course_states',
      'if effective_course is not null and not exists(select from public.courses where id=effective_course and class_scoped) then insert into user_course_states');
    execute edited;
  end loop;
end $$;
notify pgrst,'reload schema';
