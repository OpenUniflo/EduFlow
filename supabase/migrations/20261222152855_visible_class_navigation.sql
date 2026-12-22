-- Count only current issued rounds a student can still access. The teacher's
-- review inbox keeps prior submissions from their own class.
create or replace function public.classwork_navigation(p_actor uuid)
returns table(assigned bigint,todo bigint,pending bigint)
language sql stable security invoker set search_path='' as $$
  with student_tasks as (
    select d.id,row_number() over(partition by r.class_id,r.course_id,r.task_id order by r.ordinal desc) as position
    from public.visible_class_deliveries d join public.class_task_rounds r on r.round_id=d.round_id
    where d.student_id=p_actor
  ), current_status as (
    select (select s.status from public.class_task_submissions s where s.delivery_id=d.id
      and s.withdrawn_at is null order by s.created_at desc,s.id desc limit 1) as status
    from student_tasks d where d.position=1
  )
  select count(*),count(*) filter(where status is null or status='needs_revision'),
    (select count(*) from public.class_task_deliveries d
      join public.class_task_releases r on r.id=d.release_id
      join public.teaching_classes c on c.id=r.class_id
      where c.teacher_id=p_actor and (select s.status from public.class_task_submissions s
        where s.delivery_id=d.id and s.withdrawn_at is null order by s.created_at desc,s.id desc limit 1)='submitted')
  from current_status
$$;
