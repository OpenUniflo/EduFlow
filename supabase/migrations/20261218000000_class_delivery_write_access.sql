-- A preflight read cannot authorize a later write after membership changes.
-- Lock the member and (for explicitly issued editions) the matching grant.
create function private.guard_delivery_write() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  delivery uuid;
  issued public.class_task_releases;
  learner uuid;
begin
  if tg_table_name='class_task_deliveries' then
    delivery:=new.id;
  else
    delivery:=new.delivery_id;
  end if;
  select r.* into strict issued from public.class_task_deliveries d
    join public.class_task_releases r on r.id=d.release_id where d.id=delivery;
  select d.student_id into strict learner from public.class_task_deliveries d where d.id=delivery;
  perform 1 from public.teaching_class_members m
    where m.class_id=issued.class_id and m.student_id=learner for key share;
  if not found then raise insufficient_privilege; end if;
  if exists(select from public.class_course_publications p where
    (p.class_id,p.course_id,p.revision)=(issued.class_id,issued.course_id,issued.draft_revision)) then
    perform 1 from public.class_course_access a where a.student_id=learner and
      (a.class_id,a.course_id,a.revision)=(issued.class_id,issued.course_id,issued.draft_revision) for key share;
    if not found then raise insufficient_privilege; end if;
  end if;
  return new;
end $$;
revoke all on function private.guard_delivery_write() from public,anon,authenticated,service_role;

create trigger class_delivery_start_access before update of started_at on public.class_task_deliveries
  for each row when (new.started_at is not null) execute function private.guard_delivery_write();
create trigger class_submission_access before insert or update of withdrawn_at on public.class_task_submissions
  for each row execute function private.guard_delivery_write();
