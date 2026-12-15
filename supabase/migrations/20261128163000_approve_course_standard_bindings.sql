create function public.approve_course_standard_bindings(p_actor uuid,p_course text,p_assignment text,p_rubric jsonb,p_bindings jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare actual jsonb; item jsonb; inserted_count integer:=0;
begin
  if not exists(select 1 from public.profiles where id=p_actor and role in ('admin','teacher')) then raise insufficient_privilege; end if;
  select a.acceptance_criteria::jsonb into strict actual from public.course_assignments a
    join public.courses c on c.id=a.course_id and c.course_type='standard'
    where a.course_id=p_course and a.id=p_assignment for update of a;
  if actual is distinct from p_rubric or jsonb_typeof(p_bindings)<>'array' or jsonb_array_length(p_bindings)>jsonb_array_length(actual) then raise exception 'stale_rubric'; end if;
  for item in select value from jsonb_array_elements(p_bindings) loop
    if not exists(select 1 from public.mastery_criteria m join public.assignment_coverages ac on ac.node_id=m.knowledge_id
      where ac.course_id=p_course and ac.assignment_id=p_assignment and m.status='active'
      and m.id=item->>'id' and m.version=(item->>'version')::int) or not(actual ? (item->>'rubric')) then raise exception 'invalid_binding'; end if;
    if exists(select 1 from public.personal_learning_goal_criteria where course_id=p_course and assignment_id=p_assignment
      and criterion_id=item->>'id' and criterion_version=(item->>'version')::int and rubric_text=item->>'rubric') then continue; end if;
    insert into public.personal_learning_goal_criteria(course_id,assignment_id,criterion_id,criterion_version,rubric_text,position)
    select p_course,p_assignment,item->>'id',(item->>'version')::int,item->>'rubric',ordinality-1
    from jsonb_array_elements_text(actual) with ordinality r where r.value=item->>'rubric';
    inserted_count:=inserted_count+1;
  end loop;
  return inserted_count;
end $$;
revoke all on function public.approve_course_standard_bindings(uuid,text,text,jsonb,jsonb) from public,authenticated,anon;
grant execute on function public.approve_course_standard_bindings(uuid,text,text,jsonb,jsonb) to service_role;
