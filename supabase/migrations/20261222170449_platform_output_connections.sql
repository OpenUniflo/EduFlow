-- A learner's actual saved connections, never the planned requirements.
-- Return task identities only. The UI resolves unambiguous point placements.
create function public.platform_output_connections(p_actor uuid,p_course text,p_revision text)
returns table(source_task text,target_task text,basis text)
language sql stable security definer set search_path='' as $$
  select distinct a.task_id,b.task_id,l.basis
  from private.available_output_tasks b
  join private.practice_outputs dest on dest.platform_id=b.id and dest.release_id=b.release_id
  join private.practice_output_links l on l.result_id=dest.id
  join private.practice_outputs src on src.id=l.source_id
  join private.available_output_tasks a on a.id=src.platform_id and a.release_id=src.release_id
    and a.platform and a.student_id=b.student_id and a.scope=b.scope
  where b.platform and b.student_id=p_actor and b.course_id=p_course
    and b.scope=jsonb_build_array('platform',p_course,p_revision)
    and dest.revoked_at is null and src.revoked_at is null
$$;
revoke all on function public.platform_output_connections(uuid,text,text) from public,anon,authenticated;
grant execute on function public.platform_output_connections(uuid,text,text) to service_role;
notify pgrst,'reload schema';
