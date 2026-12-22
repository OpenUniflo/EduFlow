-- A selection is recorded only after explicit submission. It does not prove
-- that a workflow ran. No transitive access to the learner's other outputs.
create table private.submission_output_references (
  submission_id uuid not null references public.class_task_submissions(id),
  input text not null,
  snapshot_id uuid not null references private.practice_outputs(id),
  primary key(submission_id,input)
);
alter table private.submission_output_references enable row level security;
revoke all on private.submission_output_references from public,anon,authenticated,service_role;

create function public.submit_with_practice_outputs(p_actor uuid,p_delivery uuid,p_release uuid,
  p_request uuid,p_artifact jsonb,p_inputs jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  refs jsonb;
  selection record;
  receipt uuid;
  previous jsonb;
begin
  select r.requirements#>'{outputContract,references}' into refs
    from public.class_task_deliveries d join public.class_task_releases r on r.id=d.release_id
    where d.id=p_delivery and d.student_id=p_actor and d.release_id=p_release and d.started_at is not null
    for update of d;
  if not found or not exists(select from public.visible_class_deliveries d where d.id=p_delivery) then
    raise insufficient_privilege;
  end if;
  if jsonb_typeof(refs) is distinct from 'array' or jsonb_typeof(p_inputs) is distinct from 'object' then
    raise invalid_parameter_value;
  end if;
  select id into receipt from public.class_task_submissions where delivery_id=p_delivery
    and request_id=p_request and artifact=p_artifact and withdrawn_at is null;
  if found then
    select coalesce(jsonb_object_agg(ref.input,ref.snapshot_id),'{}') into previous
      from private.submission_output_references ref where ref.submission_id=receipt;
    if previous<>p_inputs then raise serialization_failure; end if;
    return receipt;
  end if;
  if exists(select from jsonb_array_elements(refs) link
    where link->>'required'='true' and not (p_inputs ? (link->>'input'))) then
    raise exception 'Missing required practice output' using errcode='40001';
  end if;
  -- Keep revocation ordered with receipt creation; never silently substitute
  -- the newest upstream version for the learner's selection.
  for selection in select * from jsonb_each_text(p_inputs) order by value loop
    perform 1 from private.practice_outputs o where o.id=selection.value::uuid and o.revoked_at is null for share;
    if not found or not exists(
      select from public.practice_outputs_for(p_actor,p_delivery,p_release,selection.value::uuid) o,
        jsonb_array_elements(refs) link
      where link->>'input'=selection.key and link->>'taskId'=o.task_id
        and link->>'outputId'=o.output_id and o.delivery_id<>p_delivery
        and (p_artifact->>'version'<>'2' or
          (o.body->>'type'='text' and strpos(p_artifact#>>'{response,text}',o.body->>'value')>0))) then
      raise exception 'Invalid output selection' using errcode='40001';
    end if;
  end loop;
  receipt:=public.submit_class_artifact(p_actor,p_delivery,p_release,p_request,p_artifact);
  insert into private.submission_output_references(submission_id,input,snapshot_id)
    select receipt,key,value::uuid from jsonb_each_text(p_inputs);
  return receipt;
end $$;

create function public.submitted_practice_outputs(p_actor uuid,p_submission uuid)
returns table(input text,version int,output_id text,task_id text,body jsonb)
language sql stable security definer set search_path='' as $$
  select ref.input,o.version,o.output_id,origin.task_id,b.body
  from private.submission_output_references ref
  join private.practice_outputs o on o.id=ref.snapshot_id
  join private.practice_output_bodies b on (b.delivery_id,b.digest)=(o.delivery_id,o.digest)
  join public.class_task_releases origin on origin.id=o.release_id
  join public.class_task_submissions s on s.id=ref.submission_id
  join public.class_task_deliveries d on d.id=s.delivery_id
  join public.class_task_releases r on r.id=d.release_id
  join public.teaching_classes c on c.id=r.class_id
  where s.id=p_submission and (p_actor=d.student_id or
    (p_actor=c.teacher_id and exists(select from public.profiles p where p.id=p_actor and p.role in ('teacher','admin'))))
  order by ref.input
$$;
revoke all on function public.submit_with_practice_outputs(uuid,uuid,uuid,uuid,jsonb,jsonb),
  public.submitted_practice_outputs(uuid,uuid) from public,anon,authenticated;
grant execute on function public.submit_with_practice_outputs(uuid,uuid,uuid,uuid,jsonb,jsonb),
  public.submitted_practice_outputs(uuid,uuid) to service_role;
notify pgrst,'reload schema';
