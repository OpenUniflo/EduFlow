-- Count published assignments and pending reviews without reading workflow snapshots.
create function public.classwork_navigation(p_actor uuid)
returns table(assigned bigint, todo bigint, pending bigint)
language sql stable security invoker set search_path='' as $$
  with roster as (
    select d.student_id,c.teacher_id,m.student_id is not null as current_member,
       (select s.status from public.class_task_submissions s where s.delivery_id=d.id
        order by s.created_at desc limit 1) as status
    from public.class_task_deliveries d
    join public.class_task_releases r on r.id=d.release_id
    join public.teaching_classes c on c.id=r.class_id
    left join public.teaching_class_members m on m.class_id=c.id and m.student_id=d.student_id
    where d.student_id=p_actor or c.teacher_id=p_actor
  )
  select count(*) filter(where student_id=p_actor and current_member),
    count(*) filter(where student_id=p_actor and current_member and (status is null or status='needs_revision')),
    count(*) filter(where teacher_id=p_actor and status='submitted') from roster
$$;
revoke all on function public.classwork_navigation(uuid) from public, anon, authenticated;
grant execute on function public.classwork_navigation(uuid) to service_role;
