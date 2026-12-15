alter table public.courses add column class_scoped boolean not null default false;
alter table public.courses add constraint class_courses_use_private_editions check(not class_scoped or (course_type='standard' and lifecycle<>'published' and author_user_id is not null));
create or replace function public.can_read_course(p_course_id text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.courses c where c.id=p_course_id and (
   c.class_scoped and c.author_user_id=(select auth.uid()) or
   not c.class_scoped and (
    c.course_type='standard' and c.lifecycle='published' or
    c.course_type='personal' and c.owner_user_id=(select auth.uid()) or
    c.course_type='standard' and exists(select from public.profiles p where p.id=(select auth.uid()) and p.role in ('teacher','admin'))
  )))
$$;
create policy class_course_authoring_scope on public.course_authoring_drafts as restrictive for all to authenticated
 using(public.can_read_course(course_id)) with check(public.can_read_course(course_id));
