-- A teacher simulation starts without credit for outside prerequisites.
-- Expose only the affected positions of the selected issued edition.
create function public.teacher_issued_external_targets(p_teacher uuid,p_class uuid,p_course text,p_revision integer)
returns table(node_id text)
language sql stable security definer set search_path='' as $$
  select distinct p.target_id
  from private.class_external_prerequisites p
  join public.courses c on c.id=p.course_id and c.author_user_id=p_teacher
  join public.teaching_classes t on t.id=p_class and t.teacher_id=p_teacher
  where p.course_id=p_course and p.revision=p_revision and (
    exists(select 1 from public.class_course_publications x
      where x.class_id=p_class and x.course_id=p_course and x.revision=p_revision)
    or exists(select 1 from public.class_task_releases r
      where r.class_id=p_class and r.course_id=p_course and r.draft_revision=p_revision))
  order by p.target_id
$$;
revoke all on function public.teacher_issued_external_targets(uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.teacher_issued_external_targets(uuid,uuid,text,integer) to service_role;
notify pgrst,'reload schema';
