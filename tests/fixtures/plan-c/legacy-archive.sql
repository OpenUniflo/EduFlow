\set ON_ERROR_STOP on
begin;
do $$
declare
  course text;
begin
  select id into strict course from public.courses where id like 'sample-upgrade-%';
  if (select count(*) from public.visible_class_deliveries)<>4
    or (select count(*) from public.visible_class_deliveries d join public.class_task_releases r on r.id=d.release_id
        where r.task_id='legacy' and r.draft_revision=1)<>2
    or not exists(select from public.active_class_editions where course_id=course) then
    raise exception 'Expected prior publication and both original rounds';
  end if;
  update public.courses set lifecycle='archived' where id=course;
  if exists(select from public.visible_class_deliveries)
    or exists(select from public.active_class_editions where course_id=course) then
    raise exception 'Archived delivery remained visible';
  end if;
  begin
    update public.class_task_deliveries set started_at=now();
    raise exception 'Old client started archived delivery';
  exception when insufficient_privilege then null;
  end;
  update public.courses set lifecycle='draft' where id=course;
  if exists(select from public.visible_class_deliveries)
    or exists(select from public.active_class_editions where course_id=course)
    or (select count(*) from public.class_task_submissions where feedback='Sample feedback')<>2 then
    raise exception 'Restore revived old permissions or lost historical receipts';
  end if;
end $$;
rollback;
