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
  -- Only the frozen release determines which payload may be stored.
  if exists(select from public.class_task_deliveries d
    join public.class_task_releases r on r.id=d.release_id
    where d.id=new.delivery_id and r.requirements->>'mode'='instruction') then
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
      new.artifact - array['version','workflowId','revision','pack'] = '{}'::jsonb) is not true then
    raise exception 'Expected a portable work without runs';
  end if;
  new.artifact_digest:=encode(sha256(convert_to(new.artifact::text,'UTF8')),'hex');
  return new;
end $$;
