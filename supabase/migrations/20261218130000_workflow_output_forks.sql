-- Existing frozen receipts remain unchanged. New uses must be the copy for
-- this consumer and source version. A local workflow id is not execution proof.
create or replace function public.save_linked_practice_output(p_actor uuid,p_delivery uuid,p_release uuid,
  p_output text,p_request uuid,p_body jsonb,p_sources jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  result uuid;
  refs jsonb;
  item record;
  snapshot record;
  existing uuid;
  evidence text;
begin
  select r.requirements#>'{outputContract,references}' into refs
    from public.class_task_deliveries d join public.class_task_releases r on r.id=d.release_id
    where d.id=p_delivery and d.student_id=p_actor and d.release_id=p_release and d.started_at is not null
    for update of d;
  if not found then raise insufficient_privilege; end if;
  if jsonb_typeof(p_sources) is distinct from 'object' then raise invalid_parameter_value; end if;
  select o.id into existing from private.practice_outputs o where o.delivery_id=p_delivery and o.request_id=p_request;
  result:=public.save_practice_output(p_actor,p_delivery,p_release,p_output,p_request,p_body);
  if existing is not null then
    if p_sources<>(select coalesce(jsonb_object_agg(l.input,l.source_id),'{}')
        from private.practice_output_links l where l.result_id=existing) then raise serialization_failure; end if;
    return result;
  end if;
  for item in select * from jsonb_each_text(p_sources) order by value loop
    perform 1 from private.practice_outputs o where o.id=item.value::uuid and o.revoked_at is null for share;
    if not found then raise serialization_failure; end if;
    select o.* into snapshot from public.practice_outputs_for(p_actor,p_delivery,p_release,item.value::uuid) o,
      jsonb_array_elements(refs) link
      where link->>'input'=item.key and link->>'taskId'=o.task_id
        and link->>'outputId'=o.output_id and o.delivery_id<>p_delivery;
    if not found then raise serialization_failure; end if;
    evidence:=case
      when p_body ? 'runId' and snapshot.body->>'type'<>'workflow' then 'local_run'
      when p_body->>'type'='text' and snapshot.body->>'type'='text'
        and strpos(p_body->>'value',snapshot.body->>'value')>0 then 'text'
      when p_body->>'type'='workflow' and snapshot.body->>'type'='workflow'
        and p_body#>>'{value,workflowId}'=('linked-'||p_delivery::text||'-'||snapshot.id::text) then 'workflow_copy'
      else null end;
    if evidence is null then raise invalid_parameter_value; end if;
    insert into private.practice_output_links values(result,item.key,snapshot.id,evidence);
  end loop;
  return result;
end $$;

create or replace function public.submit_with_practice_outputs(p_actor uuid,p_delivery uuid,p_release uuid,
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
        and (o.body->>'type'<>'workflow' or
          p_artifact->>'workflowId'=('linked-'||p_delivery::text||'-'||o.id::text))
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
