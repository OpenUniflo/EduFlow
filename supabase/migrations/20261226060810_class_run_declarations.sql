create or replace function public.classwork_review_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  task jsonb;
  proofs jsonb;
begin
  if tg_op = 'UPDATE' then
    if row(new.delivery_id,new.request_id,new.created_at,new.artifact,new.artifact_digest,new.runs,new.metrics)
      is distinct from row(old.delivery_id,old.request_id,old.created_at,old.artifact,old.artifact_digest,old.runs,old.metrics) then
      raise exception 'Frozen classwork cannot be replaced';
    end if;
    return new;
  end if;
  -- Only the frozen release determines which payload may be stored.
  select r.requirements into strict task from public.class_task_deliveries d
    join public.class_task_releases r on r.id=d.release_id
    where d.id=new.delivery_id for share of d,r;
  if task->>'mode'='instruction' then
    if (new.runs='[]'::jsonb and new.metrics='{}'::jsonb
      and new.artifact->'version'='2'::jsonb
      and new.artifact - array['version','response']='{}'::jsonb
      and new.artifact#>>'{response,kind}'='answer'
      and jsonb_typeof(new.artifact#>'{response,text}')='string'
      and length(new.artifact#>>'{response,text}') between 1 and 12000
      and new.artifact#>>'{response,text}' ~ '[^[:space:]]'
      and (new.artifact->'response') - array['kind','text']='{}'::jsonb) is not true then
      raise exception 'Expected a text answer' using errcode='22023';
    end if;
  elsif (new.runs = '[]'::jsonb and new.metrics = '{}'::jsonb and
      new.artifact->'version' = '1'::jsonb and new.artifact#>>'{pack,format}' = 'eduflow.workflow' and
      new.artifact#>'{pack,version}' = '2'::jsonb and
      jsonb_typeof(new.artifact#>'{pack,root,definition,nodes}')='array' and
      jsonb_typeof(new.artifact#>'{pack,children}')='array' and
      new.artifact - array['version','workflowId','revision','pack','caseResults'] = '{}'::jsonb) is not true then
    raise exception 'Expected a portable work without runs';
  end if;
  if task->>'submissionMode'='runs' then
    proofs:=new.artifact->'caseResults';
    if jsonb_typeof(proofs) is distinct from 'array' then
      raise exception 'Expected case declarations' using errcode='22023';
    end if;
    if (jsonb_array_length(proofs) between (task->>'minimumRuns')::int and 12
      and jsonb_array_length(proofs)=(select count(distinct (item->>'runId')::uuid) from jsonb_array_elements(proofs) item)
      and not exists(select from jsonb_array_elements(proofs) item where (
        jsonb_typeof(item)='object' and item-'runId'-'caseId'-'name'-'revision'-'output'='{}'::jsonb
        and item->'output'='null'::jsonb and item->'revision'=new.artifact->'revision'
        and exists(select from jsonb_array_elements(task->'cases') sample
          where item->'caseId'=sample->'id' and item->'name'=sample->'name')) is not true)
      and not exists(select from jsonb_array_elements(task->'cases') sample
        where not exists(select from jsonb_array_elements(proofs) item where item->'caseId'=sample->'id')))
      is not true then raise exception 'Incomplete case declarations' using errcode='22023'; end if;
  elsif new.artifact ? 'caseResults' then
    raise exception 'Unexpected case declarations' using errcode='22023';
  end if;
  new.artifact_digest:=encode(sha256(convert_to(new.artifact::text,'UTF8')),'hex');
  return new;
end $$;
