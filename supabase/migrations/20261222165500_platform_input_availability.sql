-- Return only declared input names and availability. Merely asking for help
-- must never start an assignment or create an output scope.
create function public.platform_input_availability(p_actor uuid,p_course text,p_task text)
returns table(input text,required boolean,available boolean)
language sql stable security definer set search_path='' as $$
  select ref->>'input',coalesce((ref->>'required')::boolean,false),
    exists(
      select from private.available_output_tasks source
      join private.practice_outputs o on o.delivery_id=source.id and o.release_id=source.release_id
      where source.platform and source.student_id=p_actor and source.course_id=c.id
        and source.task_id=ref->>'taskId' and o.output_id=ref->>'outputId' and o.revoked_at is null
    )
  from public.courses c join public.course_assignments a on a.course_id=c.id
  cross join lateral jsonb_array_elements(a.output_contract->'references') ref
  where c.id=p_course and a.id=p_task and c.lifecycle='published'
    and c.course_type='standard' and not c.class_scoped
$$;
revoke all on function public.platform_input_availability(uuid,text,text) from public,anon,authenticated;
grant execute on function public.platform_input_availability(uuid,text,text) to service_role;
notify pgrst,'reload schema';
