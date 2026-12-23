-- Reuse a confirmed reading within an issued class course without creating
-- another reading event, task receipt, or general knowledge record.
create function public.effective_class_readings(p_student uuid)
returns table(class_id uuid,course_id text,revision int,node_id text,completed_at timestamptz)
language sql stable security definer set search_path='' as $$
  with confirmed as materialized (
    select r.*, original.revision_id, original.seconds
    from public.class_point_readings r
    join public.class_course_access source
      using (student_id,class_id,course_id,revision)
    join public.teaching_class_members member using (class_id,student_id)
    left join lateral private.reading_requirement(r.course_id,r.revision,r.node_id) original on true
    where r.student_id=p_student
  )
  select a.class_id,a.course_id,a.revision,c.node_id,min(c.completed_at)
  from confirmed c
  join public.class_course_access a using (student_id,class_id,course_id)
  where a.revision=c.revision or exists (
    select from private.reading_requirement(a.course_id,a.revision,c.node_id) target
    where target.revision_id=c.revision_id and target.seconds=c.seconds
  )
  group by a.class_id,a.course_id,a.revision,c.node_id
$$;
revoke all on function public.effective_class_readings(uuid) from public,anon,authenticated;
grant execute on function public.effective_class_readings(uuid) to service_role;
notify pgrst,'reload schema';
