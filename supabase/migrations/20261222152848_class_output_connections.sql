-- This projection returns task connections only. It grants neither body
-- access nor authority to treat an output link as a teaching prerequisite.
create function public.class_output_connections(p_actor uuid,p_access uuid)
returns table(source_delivery uuid,target_delivery uuid,basis text)
language sql stable security definer set search_path='' as $$
  select distinct src.delivery_id,dest.delivery_id,link.basis
  from public.class_course_access a
  join public.class_task_releases r on (r.class_id,r.course_id,r.draft_revision)=(a.class_id,a.course_id,a.revision)
  join public.visible_class_deliveries d on d.release_id=r.id and d.student_id=a.student_id
  join private.practice_outputs dest on dest.delivery_id=d.id and dest.release_id=r.id and dest.revoked_at is null
  join private.practice_output_links link on link.result_id=dest.id
  join private.practice_outputs src on src.id=link.source_id and src.revoked_at is null
  join public.visible_class_deliveries sd on sd.id=src.delivery_id and sd.release_id=src.release_id and sd.student_id=a.student_id
  join public.class_task_releases sr on sr.id=sd.release_id
    and (sr.class_id,sr.course_id,sr.draft_revision)=(a.class_id,a.course_id,a.revision)
  where a.student_id=p_actor and a.id=p_access
$$;
revoke all on function public.class_output_connections(uuid,uuid) from public,anon,authenticated;
grant execute on function public.class_output_connections(uuid,uuid) to service_role;
notify pgrst,'reload schema';
