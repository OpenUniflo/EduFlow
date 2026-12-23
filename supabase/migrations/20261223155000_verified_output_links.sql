-- Both graphs represent confirmed retained outputs. Submitted evidence is
-- immutable and readable separately even after an output is revoked.
create view private.active_output_links as
select a.student_id,a.course_id,a.scope,a.platform,a.task_id as source_task,b.task_id as target_task,
  a.id as source_delivery,b.id as target_delivery,l.basis
from private.practice_output_links l
join private.practice_outputs dest on dest.id=l.result_id and dest.revoked_at is null
join private.practice_outputs src on src.id=l.source_id and src.revoked_at is null
join private.available_output_tasks b on b.id=dest.delivery_id and b.release_id=dest.release_id
join private.available_output_tasks a on a.id=src.delivery_id and a.release_id=src.release_id
  and a.platform=b.platform and a.student_id=b.student_id and a.scope=b.scope;
revoke all on private.active_output_links from public,anon,authenticated;

create or replace function public.class_output_connections(p_actor uuid,p_access uuid)
returns table(source_delivery uuid,target_delivery uuid,basis text)
language sql stable security definer set search_path='' as $$
  select distinct l.source_delivery,l.target_delivery,l.basis
  from public.class_course_access a join private.active_output_links l
    on l.student_id=a.student_id and not l.platform and l.course_id=a.course_id
    and l.scope->>1=a.class_id::text and l.scope->>3=a.revision::text
  where a.id=p_access and a.student_id=p_actor
$$;

create or replace function public.platform_output_connections(p_actor uuid,p_course text,p_revision text)
returns table(source_task text,target_task text,basis text)
language sql stable security definer set search_path='' as $$
  select distinct l.source_task,l.target_task,l.basis
  from private.active_output_links l
  where l.student_id=p_actor and l.platform and l.course_id=p_course
    and l.scope=jsonb_build_array('platform',p_course,p_revision)
$$;

CREATE OR REPLACE FUNCTION public.save_linked_practice_output(p_actor uuid, p_delivery uuid, p_release uuid, p_output text, p_request uuid, p_body jsonb, p_sources jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  result uuid;
  refs jsonb;
  item record;
  snapshot record;
  existing uuid;
  evidence text;
begin
  refs:=(private.lock_output_task(p_actor,p_delivery,p_release)).contract->'references';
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
      -- The service validates the local run and linked workflow ID.
      when p_body ? 'runId' then 'local_run'
      when p_body->>'type'='text' and snapshot.body->>'type'='text'
        and strpos(p_body->>'value',snapshot.body->>'value')>0 then 'text'
      when p_body->>'type'='workflow' and snapshot.body->>'type'='workflow'
        and p_body#>>'{value,workflowId}'=('linked-'||p_delivery::text||'-'||snapshot.id::text) then 'workflow_copy'
      else null end;
    if evidence is null then raise invalid_parameter_value; end if;
    insert into private.practice_output_links values(result,item.key,snapshot.id,evidence);
  end loop;
  return result;
end $function$;
