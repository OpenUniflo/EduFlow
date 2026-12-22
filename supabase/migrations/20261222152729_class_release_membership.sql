-- Record which class editions use explicit grants. This survives removal of
-- the last member so a new membership cannot reactivate historical work.
create table public.class_course_publications (
  class_id uuid not null references public.teaching_classes(id) on delete cascade,
  course_id text not null,
  revision int not null,
  primary key (class_id,course_id,revision),
  foreign key(course_id,revision) references public.class_course_editions(course_id,revision)
);
alter table public.class_course_publications enable row level security;
revoke all on public.class_course_publications from public,anon,authenticated;
grant select,insert on public.class_course_publications to service_role;
insert into public.class_course_publications
  select distinct class_id,course_id,revision from public.class_course_access;
create function public.remember_class_course_publication() returns trigger language plpgsql
security invoker set search_path='' as $$
begin
  insert into public.class_course_publications values(new.class_id,new.course_id,new.revision)
    on conflict do nothing;
  return new;
end $$;
revoke all on function public.remember_class_course_publication() from public,anon,authenticated;
create trigger remember_class_course_publication after insert on public.class_course_access
for each row execute function public.remember_class_course_publication();

-- Legacy editions still require an actual delivery and current membership.
create view public.visible_class_deliveries with(security_invoker=true) as
select d.* from public.class_task_deliveries d
join public.class_task_releases r on r.id=d.release_id
join public.teaching_class_members m on m.class_id=r.class_id and m.student_id=d.student_id
where not exists(select from public.class_course_publications p
  where (p.class_id,p.course_id,p.revision)=(r.class_id,r.course_id,r.draft_revision))
or exists(select from public.class_course_access a where a.student_id=d.student_id and
  (a.class_id,a.course_id,a.revision)=(r.class_id,r.course_id,r.draft_revision));
revoke all on public.visible_class_deliveries from public,anon,authenticated;
grant select on public.visible_class_deliveries to service_role;
notify pgrst, 'reload schema';
