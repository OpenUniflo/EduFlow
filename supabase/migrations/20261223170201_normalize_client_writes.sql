-- The older hosted and bootstrap defaults granted different client rights.
-- Course writes go through the authorized server command, including for teachers.
drop policy if exists courses_teacher_update on public.courses;

-- Keep existing SELECT, RLS and service permissions. Only the four owner
-- resources still use a user-scoped API client for writes. Deactivation must
-- not permit a cascading DELETE of assignment history.
revoke insert, update, delete, truncate, references, trigger, maintain
  on all tables in schema public from anon, authenticated;
grant insert, update on public.assistant_sessions, public.assistant_messages,
  public.user_course_states, public.user_material_states to authenticated;
grant delete on public.assistant_sessions to authenticated;

-- All three sequences back identity columns. INSERT needs no direct access.
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke insert, update, delete, truncate, references, trigger, maintain on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;

-- PostgreSQL checks EXECUTE at CREATE TRIGGER, not when the trigger fires.
-- Only the migration owner should attach these functions. Exclude extensions.
do $acl$
declare
  fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p
    where pronamespace='public'::regnamespace and prorettype='trigger'::regtype
      and proowner='postgres'::regrole and not exists (
        select from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated, service_role',fn);
  end loop;
end $acl$;
