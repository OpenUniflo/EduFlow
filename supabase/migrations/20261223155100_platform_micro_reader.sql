-- Retired additions retain their real path, unit and step IDs. Only the
-- learner already pinned to that earlier edition can resume them. A current
-- class grant, another account or a global path never supplies this right.
create function private.edition_path(student uuid,course text,path text,version integer)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from jsonb_array_elements(e.content->'paths') item
    where item->>'course_id'=e.course_id and item->>'id'=path and (item->>'revision')::integer=version
      and (item->>'class_edition')::boolean is false)
  from private.platform_enrollments a join private.platform_editions e using(course_id,revision)
  join public.courses c on c.id=a.course_id and not c.class_scoped and c.course_type='standard'
  where a.student_id=student and a.course_id=course and c.lifecycle='published' and c.revision<>a.revision
    and not exists(select from public.micro_learning_paths p where p.id=path and p.class_edition)
$$;
revoke all on function private.edition_path(uuid,text,text,integer) from public,anon,authenticated;
grant execute on function private.edition_path(uuid,text,text,integer) to service_role;

create function private.my_edition_path(course text,path text,version integer)
returns boolean language sql stable security definer set search_path='' as $$
  select private.edition_path(auth.uid(),course,path,version)
$$;
revoke all on function private.my_edition_path(text,text,integer) from public;
grant execute on function private.my_edition_path(text,text,integer) to authenticated,anon;

create policy resume_pinned_addition on public.micro_learning_paths for select to authenticated
using (status='archived' and not class_edition and scope='course'
       and private.my_edition_path(course_id,id,revision) is true);
create policy resume_pinned_units on public.micro_units for select to authenticated
using (exists(select from public.micro_learning_paths p where p.id=path_id and p.status='archived'
       and private.my_edition_path(p.course_id,p.id,p.revision) is true));
create policy resume_pinned_steps on public.micro_steps for select to authenticated
using (exists(select from public.micro_units u join public.micro_learning_paths p on p.id=u.path_id
       where u.id=unit_id and p.status='archived' and private.my_edition_path(p.course_id,p.id,p.revision) is true));

-- This is a learner read projection. Editors and public catalog generation
-- still resolve the latest published rows under their original permissions.
create view public.learner_micro_paths with (security_invoker=true) as
select p.id,p.knowledge_id,p.course_id,p.scope,p.title,p.description,p.mode,p.estimated_minutes,
  p.required,'published'::text status,p.revision,p.created_at,p.updated_at,p.class_edition
from public.micro_learning_paths p
where case when p.class_edition or p.course_id is null then p.status='published'
  else p.status in ('published','archived')
    and coalesce(private.my_edition_path(p.course_id,p.id,p.revision),p.status='published') end;
revoke all on public.learner_micro_paths from public,anon,authenticated;
grant select on public.learner_micro_paths to authenticated,anon,service_role;

-- Avoid replacing a path in place even before its first Micro attempt when
-- a student has already joined the edition through a different activity.
do $$
declare f regprocedure; body text; needle text; replacement text;
begin
  f:='private.publish_micro_edits(text,jsonb)'::regprocedure;
  body:=pg_get_functiondef(f);
  needle:='if exists(select from public.user_micro_path_progress where path_id=prior.id)';
  if position(needle in body)=0 then raise exception 'Missing path replacement guard'; end if;
  execute replace(body,needle,needle||$guard$
        or exists(select from private.platform_enrollments a join private.platform_editions e using(course_id,revision)
          where a.course_id=p_course and (e.content->'paths') @> jsonb_build_array(jsonb_build_object('id',prior.id)))$guard$);

  for f,needle,replacement in
    select p.oid::regprocedure,v.old,v.new from pg_proc p join (values
      ('record_micro_step_attempt_v2','id=p_path_id and status=''published''','id=p_path_id and status in (''published'',''archived'') and coalesce(private.edition_path(p_user_id,course_id,id,revision),status=''published'')'),
      ('record_micro_step_completion_v2','id=p_path_id and status=''published''','id=p_path_id and status in (''published'',''archived'') and coalesce(private.edition_path(p_user_id,course_id,id,revision),status=''published'')'),
      ('start_micro_for_route_v2','id=p_path_id and status=''published''','id=p_path_id and status in (''published'',''archived'') and coalesce(private.edition_path(p_user_id,course_id,id,revision),status=''published'')'),
      ('validate_learning_interaction_link','id=new.path_id and status=''published''','id=new.path_id and status in (''published'',''archived'') and coalesce(private.my_edition_path(course_id,id,revision),status=''published'')'),
      ('micro_progress_gaps','and p.status=''published''','and (p.status=''published'' or (p.status=''archived'' and private.edition_path(p_student,p.course_id,p.id,p.revision)))')
    ) v(name,old,new) on p.proname=v.name and p.pronamespace='public'::regnamespace
  loop
    body:=pg_get_functiondef(f);
    if position(needle in body)=0 then raise exception 'Unexpected path check %',f; end if;
    execute replace(body,needle,replacement);
  end loop;
end $$;
