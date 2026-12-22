-- A declared connection or a draft selection is not a recorded use. For text
-- the source must be included. For a local run retain the run id and matching
-- selected snapshot identity, never the whole run or its other inputs.
create table private.practice_output_links (
  result_id uuid not null references private.practice_outputs(id),
  input text not null,
  source_id uuid not null references private.practice_outputs(id),
  basis text not null check (basis in ('text','local_run','workflow_copy')),
  primary key(result_id,input),
  check(result_id<>source_id)
);
alter table private.practice_output_links enable row level security;
revoke all on private.practice_output_links from public,anon,authenticated,service_role;

create function public.save_linked_practice_output(p_actor uuid,p_delivery uuid,p_release uuid,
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
        and p_body#>>'{value,workflowId}'=snapshot.id::text then 'workflow_copy'
      else null end;
    if evidence is null then raise invalid_parameter_value; end if;
    insert into private.practice_output_links values(result,item.key,snapshot.id,evidence);
  end loop;
  return result;
end $$;

-- Only the learner may walk the history, starting from an authorized version.
-- UNION visits a shared predecessor once. A removed source is not a permission
-- to retrieve its body, nor may the trace reveal an inaccessible task.
create function public.practice_output_trace(p_actor uuid,p_delivery uuid,p_release uuid,p_snapshot uuid)
returns table(id uuid,title text,version int,source_id uuid,input text,basis text)
language sql stable security definer set search_path='' as $$
  with recursive reachable(snapshot) as (
    select o.id from public.practice_outputs_for(p_actor,p_delivery,p_release,p_snapshot) o
      where o.id=p_snapshot
    union
    select l.source_id from reachable x
      join private.practice_output_links l on l.result_id=x.snapshot
      join private.practice_outputs o on o.id=l.source_id and o.revoked_at is null
      join public.visible_class_deliveries d on d.id=o.delivery_id and d.release_id=o.release_id and d.student_id=p_actor
  )
  select o.id,r.requirements->>'title',o.version,l.source_id,l.input,l.basis
    from reachable x join private.practice_outputs o on o.id=x.snapshot
    join public.class_task_releases r on r.id=o.release_id
    left join private.practice_output_links l on l.result_id=o.id and l.source_id in (select snapshot from reachable)
    order by o.created_at desc,o.id,l.input
$$;
revoke all on function public.save_linked_practice_output(uuid,uuid,uuid,text,uuid,jsonb,jsonb),
  public.practice_output_trace(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.save_linked_practice_output(uuid,uuid,uuid,text,uuid,jsonb,jsonb),
  public.practice_output_trace(uuid,uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
