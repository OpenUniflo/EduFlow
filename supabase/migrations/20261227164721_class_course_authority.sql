-- Class publication already locks the class, principals, course and authoring
-- overlay, including publications with no tasks. Check the same authority as
-- save_course_draft after those locks and before issuing the edition.
create or replace function public.lock_class_publication_draft(p_actor uuid,p_class uuid,p_course text,p_revision integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform from public.teaching_classes where id=p_class and teacher_id=p_actor for share;
  if not found then raise insufficient_privilege; end if;
  perform from public.profiles where id=p_actor and role in ('teacher','admin') for share;
  if not found then raise insufficient_privilege; end if;
  perform from public.courses where id=p_course and author_user_id=p_actor and lifecycle<>'archived' for share;
  if not found then raise insufficient_privilege; end if;
  perform from public.course_authoring_drafts where course_id=p_course and author_user_id=p_actor
    and revision=p_revision for share;
  if not found then raise serialization_failure; end if;
  if not exists(select from public.course_authoring_scope(p_actor,p_course) a
    where a.course_id=p_course and a.author_user_id=p_actor and a.draft_revision=p_revision)
    then raise insufficient_privilege; end if;
end $$;

-- Copying and archiving may involve an empty or an archived class course.
-- Do not turn either operation into publication or a text-only mandate.
create function private.lock_owned_class_course(p_actor uuid,p_course text)
returns integer language plpgsql set search_path='' as $$
declare
  original integer;
begin
  perform from public.profiles where id=p_actor and role in ('teacher','admin') for share;
  if not found then raise insufficient_privilege; end if;
  perform from public.courses where id=p_course and author_user_id=p_actor and class_scoped for update;
  if not found then raise insufficient_privilege; end if;
  perform from public.course_authoring_drafts where course_id=p_course for share;
  select a.draft_revision into original from public.course_authoring_scope(p_actor,p_course) a
    where a.course_id=p_course and a.class_scoped and a.author_user_id=p_actor;
  if not found then raise insufficient_privilege; end if;
  return original;
end $$;
revoke all on function private.lock_owned_class_course(uuid,text) from public,anon,authenticated,service_role;

-- The service remaps the validated overlay. Bind it to the locked source
-- revision, then use the one existing draft writer in this transaction.
create function public.copy_class_course(p_actor uuid,p_source text,p_revision integer,
  p_course text,p_title text,p_description text,p_target text,p_accent text,p_payload jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
  if private.lock_owned_class_course(p_actor,p_source) is distinct from p_revision
     or (p_revision=0) is distinct from (p_payload is null)
    then raise serialization_failure; end if;
  if p_payload ?| array['maintenance','practiceCopy','practiceMove'] then raise invalid_parameter_value; end if;
  insert into public.courses(id,title,class_scoped,description,target_outcome,accent_color,
    generation_status,lifecycle,author_user_id,revision,created_at,updated_at)
  values(p_course,p_title,true,p_description,p_target,p_accent,'draft','draft',p_actor,'draft-1',now(),now());
  insert into public.course_curricula(course_id,id,generation_mode) values(p_course,p_course||':curriculum','manual');
  if p_payload is not null then
    if jsonb_array_length(p_payload#>'{state,practiceLinks}')>0 then
      p_payload:=p_payload||jsonb_build_object('practiceCopy',jsonb_build_object('courseId',p_source,'revision',p_revision));
    end if;
    perform public.save_course_draft(p_actor,p_course,0,p_payload);
  end if;
end $$;
revoke all on function public.copy_class_course(uuid,text,integer,text,text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.copy_class_course(uuid,text,integer,text,text,text,text,text,jsonb) to service_role;

create function public.set_class_course_lifecycle(p_actor uuid,p_course text,p_lifecycle text)
returns table(id text,lifecycle text) language plpgsql security definer set search_path='' as $$
begin
  perform private.lock_owned_class_course(p_actor,p_course);
  if p_lifecycle is null or p_lifecycle not in ('draft','archived') then raise invalid_parameter_value; end if;
  return query update public.courses c set lifecycle=p_lifecycle,updated_at=now()
    where c.id=p_course returning c.id,c.lifecycle;
end $$;
revoke all on function public.set_class_course_lifecycle(uuid,text,text) from public,anon,authenticated;
grant execute on function public.set_class_course_lifecycle(uuid,text,text) to service_role;

-- These readers already require a named author. Preserve the existing
-- non-class branch, and narrow only authorship of class-scoped courses.
-- The same teacher may still hold an independent learner grant.
create function private.named_author_courses(p_actor uuid,p_course text)
returns table(course_id text) language sql stable set search_path='' as $$
  select c.id from public.courses c
  where c.author_user_id=p_actor and (p_course is null or c.id=p_course)
    and (not c.class_scoped or c.id in (
      select a.course_id from public.course_authoring_scope(p_actor,p_course) a
      where a.class_scoped and a.author_user_id=p_actor
    ))
$$;
revoke all on function private.named_author_courses(uuid,text) from public,anon,authenticated,service_role;

-- Keep class_map_points and class_draft_map_points intact. The latter also
-- feeds the independent, restricted text-maintenance overlay. Author filtering
-- must precede the map window's version, counts and paging.
do $guard$
declare
  line record;
  body text;
begin
  for line in select * from (values
    ('public.can_read_course(text)'::regprocedure,
     $old$c.class_scoped and c.author_user_id=(select auth.uid())$old$,
     $new$c.class_scoped and exists(select from private.named_author_courses((select auth.uid()),c.id))$new$),
    ('public.authorized_point_window(uuid,integer,integer)'::regprocedure,
     $old$from public.class_map_points where viewer_id=p_actor$old$,
     $new$from public.class_map_points where viewer_id=p_actor
        and (not authored or course_id in (select course_id from private.named_author_courses(p_actor,null)))$new$),
    ('public.authorized_point_window(uuid,integer,integer)'::regprocedure,
     $old$from public.class_draft_map_points where viewer_id=p_actor$old$,
     $new$from public.class_draft_map_points where viewer_id=p_actor
        and course_id in (select course_id from private.named_author_courses(p_actor,null))$new$),
    ('public.recover_author_point(uuid,text,text)'::regprocedure,
     $old$where d.viewer_id=p_actor and d.course_id=p_course$old$,
     $new$where d.viewer_id=p_actor and d.course_id=p_course
    and exists(select from private.named_author_courses(p_actor,p_course))$new$),
    ('public.reusable_point_revisions(uuid,jsonb,text)'::regprocedure,
     $old$c.author_user_id=p_actor and c.lifecycle<>'archived'$old$,
     $new$c.id in (select course_id from private.named_author_courses(p_actor,null)) and c.lifecycle<>'archived'$new$),
    ('private.assert_practice_links(text,jsonb,jsonb)'::regprocedure,
     $old$if origin is null then raise sqlstate 'PT409' using message='practice_location_changed'; end if;$old$,
     $new$if origin is null then raise sqlstate 'PT409' using message='practice_location_changed'; end if;
      if not exists(select from public.courses c where c.id=p_course and exists(
        select from private.named_author_courses(c.author_user_id,p_change#>>'{practiceCopy,courseId}')))
        then raise insufficient_privilege; end if;$new$),
    ('public.teacher_issued_micro(uuid,uuid,text,integer)'::regprocedure,
     $old$join public.courses c on c.id=f.course_id and c.author_user_id=p_teacher$old$,
     $new$join private.named_author_courses(p_teacher,p_course) c on c.course_id=f.course_id$new$),
    ('public.teacher_issued_external_targets(uuid,uuid,text,integer)'::regprocedure,
     $old$join public.courses c on c.id=p.course_id and c.author_user_id=p_teacher$old$,
     $new$join private.named_author_courses(p_teacher,p_course) c on c.course_id=p.course_id$new$)
  ) as changes(fn,prior,replacement)
  loop
    body:=pg_get_functiondef(line.fn);
    if cardinality(string_to_array(body,line.prior)) is distinct from 2 then
      raise exception 'Unexpected author check in %',line.fn;
    end if;
    execute replace(body,line.prior,line.replacement);
  end loop;
end $guard$;

-- The direct knowledge reader and the assistant use authenticated RLS.
-- Reuse the caller-bound course check for recorded origins. It distinguishes
-- class courses from platform copies and does not query the knowledge graph.
alter policy active_class_point_author on public.knowledge_nodes
  using (scope<>'user' or not (provenance @> '[{"source":"class-course"}]'::jsonb)
    or (exists(select from public.profiles p where p.id=(select auth.uid()) and p.role in ('teacher','admin'))
      and not exists(select from jsonb_array_elements(provenance) origin
        where origin->>'source'='class-course' and nullif(origin->>'courseId','') is not null
          and not public.can_read_course(origin->>'courseId'))));

notify pgrst,'reload schema';
