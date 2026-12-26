-- Catalog reads and the related curriculum tables share this RLS predicate.
-- A teaching role alone does not grant another author's private draft or archive.
-- Keep the existing maintenance path for unassigned platform content.
create or replace function public.can_read_course(p_course_id text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select from public.courses c
    where c.id = p_course_id and (
      (not c.class_scoped and c.course_type='standard' and c.lifecycle='published')
      or (not c.class_scoped and c.course_type='personal' and c.owner_user_id=(select auth.uid()))
      or (
        (c.class_scoped and c.author_user_id=(select auth.uid())
          or not c.class_scoped and c.course_type='standard'
             and (c.author_user_id is null or c.author_user_id=(select auth.uid())))
        and exists (
          select from public.profiles p where p.id=(select auth.uid()) and p.role in ('teacher','admin')
        )
      )
    )
  )
$$;
