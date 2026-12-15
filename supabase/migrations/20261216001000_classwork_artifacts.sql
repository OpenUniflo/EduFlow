-- Legacy rows keep their historical evidence. New receipts freeze a portable work only.
alter table public.class_task_submissions
  add column artifact jsonb,
  add column artifact_digest text;

create or replace function public.classwork_review_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op = 'UPDATE' then
    if row(new.delivery_id,new.request_id,new.created_at,new.artifact,new.artifact_digest,new.runs,new.metrics)
      is distinct from row(old.delivery_id,old.request_id,old.created_at,old.artifact,old.artifact_digest,old.runs,old.metrics) then
      raise exception 'Frozen classwork cannot be replaced';
    end if;
    return new;
  end if;
  if (new.runs = '[]'::jsonb and new.metrics = '{}'::jsonb and
      new.artifact->'version' = '1'::jsonb and new.artifact#>>'{pack,format}' = 'eduflow.workflow' and
      new.artifact#>'{pack,version}' = '2'::jsonb and
      jsonb_typeof(new.artifact#>'{pack,root,definition,nodes}')='array' and
      jsonb_typeof(new.artifact#>'{pack,children}')='array' and
      new.artifact - array['version','workflowId','revision','pack'] = '{}'::jsonb) is not true then
    raise exception 'Expected a portable work without runs';
  end if;
  new.artifact_digest:=encode(sha256(convert_to(new.artifact::text,'UTF8')),'hex');
  return new;
end $$;
drop trigger classwork_frozen_review on public.class_task_submissions;
create trigger classwork_frozen_review before insert or update
on public.class_task_submissions for each row execute function public.classwork_review_guard();

revoke execute on function public.submit_class_work(uuid,uuid,uuid,uuid,jsonb,jsonb) from service_role;
create function public.submit_class_artifact(p_actor uuid,p_delivery uuid,p_release uuid,p_request uuid,p_artifact jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare previous public.class_task_submissions; existing uuid;
begin
  perform 1 from public.class_task_deliveries d
    where d.id=p_delivery and d.student_id=p_actor and d.release_id=p_release and d.started_at is not null
    and exists(select from public.class_task_releases r join public.teaching_class_members m on m.class_id=r.class_id
               where r.id=d.release_id and m.student_id=p_actor) for update;
  if not found then raise insufficient_privilege; end if;
  select id into existing from public.class_task_submissions
    where delivery_id=p_delivery and request_id=p_request and artifact=p_artifact and withdrawn_at is null;
  if found then return existing; end if;
  if exists(select from public.class_task_submissions where delivery_id=p_delivery and request_id=p_request) then
    raise exception 'classwork_request_used' using errcode='23505';
  end if;
  select * into previous from public.class_task_submissions where delivery_id=p_delivery and withdrawn_at is null
    order by created_at desc,id desc limit 1;
  if found and previous.status <> 'needs_revision' then raise serialization_failure; end if;
  insert into public.class_task_submissions(delivery_id,request_id,runs,metrics,artifact)
    values(p_delivery,p_request,'[]','{}',p_artifact) returning id into existing;
  return existing;
end $$;
revoke all on function public.submit_class_artifact(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.submit_class_artifact(uuid,uuid,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
