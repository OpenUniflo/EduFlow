-- Legacy editions may have task deliveries but no explicit grants. Record the
-- closed release scope at archival so reopening a draft cannot revive them.
create or replace function private.revoke_archived_class_access() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.class_course_publications(class_id,course_id,revision)
    select distinct r.class_id,r.course_id,r.draft_revision from public.class_task_releases r
      join public.class_course_editions e on e.course_id=r.course_id and e.revision=r.draft_revision
      where r.course_id=new.id on conflict do nothing;
  delete from public.class_course_access where course_id=new.id;
  return new;
end $$;
insert into public.class_course_publications(class_id,course_id,revision)
  select distinct r.class_id,r.course_id,r.draft_revision from public.class_task_releases r
    join public.class_course_editions e on e.course_id=r.course_id and e.revision=r.draft_revision
    join public.courses c on c.id=r.course_id and c.lifecycle='archived'
    on conflict do nothing;

-- A past edition is historical information, not proof of a live publication.
create view public.active_class_editions with(security_invoker=true) as
select course_id,max(revision) revision from (
  select a.course_id,a.revision from public.class_course_access a
  union all
  select r.course_id,r.draft_revision from public.visible_class_deliveries d
    join public.class_task_releases r on r.id=d.release_id
) editions group by course_id;
revoke all on public.active_class_editions from public,anon,authenticated;
grant select on public.active_class_editions to service_role;
notify pgrst,'reload schema';
