-- A publication remains in history; an archived course cannot authorize
-- fresh teaching reads. Reopening the draft does not republish prior grants.
create function private.revoke_archived_class_access() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from public.class_course_access where course_id=new.id;
  return new;
end $$;
revoke all on function private.revoke_archived_class_access() from public,anon,authenticated,service_role;
create trigger revoke_archived_class_access after update of lifecycle on public.courses
  for each row when (new.lifecycle='archived' and old.lifecycle is distinct from new.lifecycle)
  execute function private.revoke_archived_class_access();

-- Only explicit grants are removed. Authorship, positions, readings, outputs,
-- submissions, knowledge and publications survive. Legacy editions predate grants.
delete from public.class_course_access a using public.courses c
  where c.id=a.course_id and c.lifecycle='archived';

create function private.require_open_class_course() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.courses where id=new.course_id and lifecycle<>'archived' for share;
  if not found then raise insufficient_privilege; end if;
  return new;
end $$;
revoke all on function private.require_open_class_course() from public,anon,authenticated,service_role;
create trigger require_open_class_grant before insert on public.class_course_access
  for each row execute function private.require_open_class_course();
create trigger require_open_class_task before insert on public.class_task_releases
  for each row execute function private.require_open_class_course();
create trigger require_open_class_draft before insert or update on public.course_authoring_drafts
  for each row when(new.payload->>'classPointVersion'='1') execute function private.require_open_class_course();

create or replace view public.visible_class_deliveries with(security_invoker=true) as
select d.* from public.class_task_deliveries d
join public.class_task_releases r on r.id=d.release_id
join public.courses c on c.id=r.course_id and c.lifecycle<>'archived'
join public.teaching_class_members m on m.class_id=r.class_id and m.student_id=d.student_id
where not exists(select from public.class_course_publications p
  where (p.class_id,p.course_id,p.revision)=(r.class_id,r.course_id,r.draft_revision))
or exists(select from public.class_course_access a where a.student_id=d.student_id and
  (a.class_id,a.course_id,a.revision)=(r.class_id,r.course_id,r.draft_revision));

-- Legacy deliveries need a write-time course lock too, including when the
-- request passed eligibility immediately before archival.
create function private.check_delivery_course() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  delivery uuid;
begin
  if tg_table_name='class_task_deliveries' then delivery:=new.id;
  else delivery:=new.delivery_id; end if;
  perform 1 from public.class_task_deliveries d
    join public.class_task_releases r on r.id=d.release_id
    join public.courses c on c.id=r.course_id and c.lifecycle<>'archived'
    where d.id=delivery for share of c;
  if not found then raise insufficient_privilege; end if;
  return new;
end $$;
revoke all on function private.check_delivery_course() from public,anon,authenticated,service_role;
create trigger check_course_before_start before update of started_at on public.class_task_deliveries
  for each row when(new.started_at is not null) execute function private.check_delivery_course();
create trigger check_course_before_submit before insert or update of withdrawn_at on public.class_task_submissions
  for each row execute function private.check_delivery_course();
notify pgrst,'reload schema';
