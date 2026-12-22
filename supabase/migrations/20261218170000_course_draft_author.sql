-- A public edition grants no access to its author's unpublished changes.
-- Keep existing role-based maintenance for unassigned platform content.
create policy course_draft_author_read on public.course_authoring_drafts
as restrictive for select to authenticated
using (exists (
  select from public.courses c
  where c.id=course_authoring_drafts.course_id and (
    (c.course_type='personal' and c.owner_user_id=(select auth.uid())) or
    (c.course_type='standard' and (c.author_user_id is null or c.author_user_id=(select auth.uid())))
  )
));
