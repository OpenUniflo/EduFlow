-- Draft changes go through the owner-checked commands. The service needs
-- reads for authoring, while authenticated readers remain subject to RLS.
-- REVOKE ALL also removes MAINTAIN on servers that support it.
revoke all privileges on table public.course_authoring_drafts
  from public, anon, authenticated, service_role;
grant select on table public.course_authoring_drafts to authenticated, service_role;

notify pgrst, 'reload schema';
