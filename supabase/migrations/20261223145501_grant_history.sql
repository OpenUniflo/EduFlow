set local lock_timeout='2s';
-- Earlier enrollment rows do not carry an authoritative join time.
alter table private.platform_enrollments add column granted_at timestamptz;
alter table private.platform_enrollments alter column granted_at set default now();

create function public.platform_grant_times(p_actor uuid,p_course text)
returns table(course_id text,revision text,granted_at timestamptz)
language sql stable security definer set search_path='' as $$
  select a.course_id,a.revision,a.granted_at
  from private.platform_enrollments a
  join public.courses c on c.id=a.course_id and c.lifecycle='published' and not c.class_scoped and c.course_type='standard'
  where a.student_id=p_actor and (p_course is null or a.course_id=p_course)
$$;
revoke all on function public.platform_grant_times(uuid,text) from public,anon,authenticated;
grant execute on function public.platform_grant_times(uuid,text) to service_role;

-- A teacher loses access to the payload on withdrawal. Keep the owner's receipt.
CREATE OR REPLACE FUNCTION public.submitted_practice_outputs(p_actor uuid, p_submission uuid)
 RETURNS TABLE(input text, version integer, output_id text, task_id text, body jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select ref.input,o.version,o.output_id,origin.task_id,b.body
  from private.submission_output_references ref
  join private.practice_outputs o on o.id=ref.snapshot_id
  join private.practice_output_bodies b on (b.delivery_id,b.digest)=(o.delivery_id,o.digest)
  join public.class_task_releases origin on origin.id=o.release_id
  join public.class_task_submissions s on s.id=ref.submission_id
  join public.class_task_deliveries d on d.id=s.delivery_id
  join public.class_task_releases r on r.id=d.release_id
  join public.teaching_classes c on c.id=r.class_id
  where s.id=p_submission and (p_actor=d.student_id or
    (s.withdrawn_at is null and p_actor=c.teacher_id and exists(select from public.profiles p where p.id=p_actor and p.role in ('teacher','admin'))))
  order by ref.input
$function$;
