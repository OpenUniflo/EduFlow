-- Platform publication consumes the draft. Never recycle that integer on
-- the next save: class editions and old confirmations still refer to it.
create table private.course_revision_clock(
  course_id text primary key references public.courses(id) on delete cascade,
  last_revision integer not null
);
alter table private.course_revision_clock enable row level security;
revoke all on private.course_revision_clock from public,anon,authenticated,service_role;
insert into private.course_revision_clock
select course_id,max(revision) from (
  select course_id,revision from public.class_course_editions
  union all select course_id,revision from public.course_authoring_drafts
) used group by course_id;
create function private.assign_draft_revision() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    insert into private.course_revision_clock as clock values(new.course_id,new.revision)
    on conflict(course_id) do update set last_revision=greatest(clock.last_revision+1,excluded.last_revision)
    returning last_revision into new.revision;
  elsif new.revision<>old.revision then
    if new.revision<>old.revision+1 then raise serialization_failure; end if;
    update private.course_revision_clock set last_revision=new.revision
      where course_id=new.course_id and last_revision=old.revision;
    if not found then raise serialization_failure; end if;
  end if;
  return new;
end $$;
revoke all on function private.assign_draft_revision() from public,anon,authenticated,service_role;
create trigger assign_draft_revision before insert or update of revision on public.course_authoring_drafts
  for each row execute function private.assign_draft_revision();
