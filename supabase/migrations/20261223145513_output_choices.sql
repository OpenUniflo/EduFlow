set local lock_timeout='2s';
-- One input, one selected snapshot. Old contracts have one candidate and no self entry.
-- A self-supplied value occupies a reserved port on the consumer's own delivery.
-- Do not grant visibility to any other task through a self port.
create function private.matches_practice_source(ref jsonb, task text, port text, same_delivery boolean)
returns boolean language sql immutable set search_path='' as $$
  select case when same_delivery then
    ref->>'allowSelf'='true' and ref->>'input'<>'workflow' and port='@input/'||(ref->>'input')
  else left(port,7)<>'@input/' and (
    (task=ref->>'taskId' and port=ref->>'outputId') or exists(
      select from jsonb_array_elements(ref->'alternatives') candidate
      where task=candidate->>'taskId' and port=candidate->>'outputId'))
  end
$$;
revoke all on function private.matches_practice_source(jsonb,text,text,boolean) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.practice_outputs_for(p_actor uuid, p_delivery uuid, p_release uuid, p_snapshot uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, delivery_id uuid, task_id text, output_id text, version integer, created_at timestamp with time zone, digest text, body jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.id,o.delivery_id,source.task_id,o.output_id,o.version,o.created_at,o.digest,
    case when p_snapshot=o.id then b.body end
  from private.available_output_tasks target
  join private.available_output_tasks source on source.scope=target.scope and source.student_id=target.student_id
  join private.practice_outputs o on o.delivery_id=source.id and o.release_id=source.release_id
  join private.practice_output_bodies b on b.delivery_id=o.delivery_id and b.digest=o.digest
  where target.id=p_delivery and target.student_id=p_actor and target.release_id=p_release
    and o.revoked_at is null and (p_snapshot is null or p_snapshot=o.id)
    and (source.id=target.id or exists(
      select from jsonb_array_elements(target.contract->'references') ref
      where private.matches_practice_source(ref,source.task_id,o.output_id,false)))
  order by o.created_at desc,o.id
$function$;
CREATE OR REPLACE FUNCTION public.platform_input_availability(p_actor uuid, p_course text, p_task text)
 RETURNS TABLE(input text, required boolean, available boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select ref->>'input',coalesce((ref->>'required')::boolean,false),
    exists(
      select from private.available_output_tasks source
      join private.practice_outputs o on o.delivery_id=source.id and o.release_id=source.release_id
      where source.platform and source.student_id=p_actor and source.course_id=c.id
        and private.matches_practice_source(ref,source.task_id,o.output_id,source.task_id=a.id) and o.revoked_at is null
    )
  from public.courses c join lateral public.practice_tasks(p_actor,c.id) a on a.course_id=c.id
  cross join lateral jsonb_array_elements(a.output_contract->'references') ref
  where c.id=p_course and a.id=p_task and c.lifecycle='published'
    and c.course_type='standard' and not c.class_scoped
$function$;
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
      where link->>'input'=item.key and private.matches_practice_source(link,o.task_id,o.output_id,o.delivery_id=p_delivery);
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
CREATE OR REPLACE FUNCTION public.submit_with_practice_outputs(p_actor uuid, p_delivery uuid, p_release uuid, p_request uuid, p_artifact jsonb, p_inputs jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      where link->>'input'=selection.key and private.matches_practice_source(link,o.task_id,o.output_id,o.delivery_id=p_delivery)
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
end $function$;
CREATE OR REPLACE FUNCTION private.pin_platform_inputs()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare refs jsonb; chosen jsonb; item record; target private.available_output_tasks;
begin
  select a.output_contract->'references' into refs from public.practice_tasks(new.user_id,new.course_id) a
    join public.courses c on c.id=a.course_id and c.course_type='standard' and not c.class_scoped
    where a.course_id=new.course_id and a.id=new.assignment_id;
  chosen:=coalesce(new.response->'practiceInputs','{}');
  if jsonb_typeof(chosen)<>'object' or exists(select from jsonb_array_elements(refs) link
      where link->>'required'='true' and not (chosen ? (link->>'input')))
    then raise exception 'Missing required practice output' using errcode='PT409'; end if;
  if chosen='{}' then return new; end if;
  select * into target from private.available_output_tasks t where t.platform and t.student_id=new.user_id
    and t.course_id=new.course_id and t.task_id=new.assignment_id;
  if not found then raise exception 'Missing output scope' using errcode='PT409'; end if;
  for item in select * from jsonb_each_text(chosen) order by value loop
    perform 1 from private.practice_outputs o where o.id=item.value::uuid and o.revoked_at is null for share;
    if not found or not exists(
      select from public.practice_outputs_for(new.user_id,target.id,target.release_id,item.value::uuid) o,
        jsonb_array_elements(refs) link
      where link->>'input'=item.key and private.matches_practice_source(link,o.task_id,o.output_id,o.delivery_id=target.id) and
        case new.response->>'kind'
          when 'answer' then o.body->>'type'='text' and strpos(new.response->>'text',o.body->>'value')>0
          when 'workflow' then o.body->>'type'<>'workflow' or
            new.response#>>'{workflowSnapshot,workflowId}'='linked-'||target.id::text||'-'||o.id::text
          else false end)
      then raise exception 'Invalid output selection' using errcode='PT409'; end if;
    insert into private.platform_submission_inputs values(new.id,item.key,item.value::uuid);
  end loop;
  return new;
end
$function$;
CREATE OR REPLACE FUNCTION public.save_practice_output(p_actor uuid, p_delivery uuid, p_release uuid, p_output text, p_request uuid, p_body jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  declaration jsonb;
  previous private.practice_outputs;
  fingerprint text;
  next_version int;
  result uuid;
  task private.available_output_tasks;
  platform uuid;
begin
  task:=private.lock_output_task(p_actor,p_delivery,p_release);
  if task.platform then platform:=task.id; end if;
  if left(p_output,7)='@input/' then
    -- The server validates the declared field schema and privacy before this RPC.
    if p_body ?| array['runId','caseId'] or p_body->>'type' not in ('text','json')
       or not exists(select from jsonb_array_elements(task.contract->'references') ref
         where private.matches_practice_source(ref,task.task_id,p_output,true))
       then raise insufficient_privilege; end if;
    declaration:=jsonb_build_object('type',p_body->>'type');
  else
    select item into declaration from jsonb_array_elements(task.contract->'outputs') item
      where item->>'id'=p_output;
  end if;
  if declaration is null then raise insufficient_privilege; end if;
  if (jsonb_typeof(p_body)='object' and p_body->>'type'=declaration->>'type'
    and p_body ? 'value' and p_body - array['type','value','runId','caseId','generatedAt']='{}'
    and case p_body->>'type'
      when 'text' then jsonb_typeof(p_body->'value')='string' and length(btrim(p_body->>'value'))>0
      when 'json' then jsonb_typeof(p_body->'value') in ('number','boolean','array','object')
      when 'workflow' then p_body#>>'{value,pack,format}'='eduflow.workflow'
      else false end) is not true then raise invalid_parameter_value; end if;
  fingerprint:=encode(sha256(convert_to(p_body::text,'UTF8')),'hex');
  select * into previous from private.practice_outputs
    where delivery_id=p_delivery and request_id=p_request;
  if found then
    if previous.output_id=p_output and previous.release_id=p_release and previous.digest=fingerprint
      and previous.revoked_at is null then return previous.id; end if;
    raise serialization_failure;
  end if;
  insert into private.practice_output_bodies(delivery_id,digest,body,platform_id) values(p_delivery,fingerprint,p_body,platform)
    on conflict do nothing;
  select coalesce(max(version),0)+1 into next_version from private.practice_outputs
    where delivery_id=p_delivery and release_id=p_release and output_id=p_output;
  insert into private.practice_outputs(delivery_id,release_id,output_id,request_id,version,digest,platform_id)
    values(p_delivery,p_release,p_output,p_request,next_version,fingerprint,platform) returning id into result;
  return result;
end $function$;
CREATE OR REPLACE FUNCTION public.practice_output_trace(p_actor uuid, p_delivery uuid, p_release uuid, p_snapshot uuid)
 RETURNS TABLE(id uuid, title text, version integer, source_id uuid, input text, basis text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with recursive reachable(snapshot) as (
    select o.id from public.practice_outputs_for(p_actor,p_delivery,p_release,p_snapshot) o
      where o.id=p_snapshot
    union
    select l.source_id from reachable x
      join private.practice_output_links l on l.result_id=x.snapshot
      join private.practice_outputs o on o.id=l.source_id and o.revoked_at is null
      join private.available_output_tasks d on d.id=o.delivery_id and d.release_id=o.release_id and d.student_id=p_actor
  )
  select o.id,case when left(o.output_id,7)='@input/' then '自行提供 · '||substr(o.output_id,8) else r.title end,o.version,l.source_id,l.input,l.basis
    from reachable x join private.practice_outputs o on o.id=x.snapshot
    join private.available_output_tasks r on r.id=o.delivery_id and r.release_id=o.release_id and r.student_id=p_actor
    left join private.practice_output_links l on l.result_id=o.id and l.source_id in (select snapshot from reachable)
    order by o.created_at desc,o.id,l.input
$function$;
