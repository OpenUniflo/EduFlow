-- Only future reviews have a verifiable time. Do not infer it from submission.
alter table public.class_task_submissions add column reviewed_at timestamptz;
create function private.stamp_class_review() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='INSERT' then
    new.reviewed_at:=null;
  elsif old.status='submitted' and new.status in ('accepted','needs_revision') then
    new.reviewed_at:=clock_timestamp();
  else
    new.reviewed_at:=old.reviewed_at;
  end if;
  return new;
end $$;
revoke all on function private.stamp_class_review() from public,anon,authenticated;
create trigger stamp_class_review before insert or update of status,reviewed_at on public.class_task_submissions
  for each row execute function private.stamp_class_review();

create or replace function public.classwork_latest_receipts(p_deliveries uuid[])
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(latest)),'[]') from (
   select distinct on(delivery_id) id,delivery_id,created_at,status,metrics,feedback,reviewed_at
   from public.class_task_submissions
   where delivery_id=any(p_deliveries) and withdrawn_at is null
   order by delivery_id,created_at desc,id desc
 ) latest
$$;
notify pgrst,'reload schema';
