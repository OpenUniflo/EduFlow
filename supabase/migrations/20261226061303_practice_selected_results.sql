-- An explicit result delivery is a projection of individual browser runs.
-- No complete run payload, source body or editor file is a default field.
create function private.check_selected_results(task jsonb, work jsonb, template text, release_id text)
returns void language plpgsql immutable set search_path='' as $$
declare
  fields jsonb:=task->'resultFields';
  proofs jsonb:=work->'caseResults';
  required_runs int:=(task->>'minimumRuns')::int;
  children jsonb:=work->'referenceVersions';
  item jsonb;
  value_type text;
  field record;
  expected int;
begin
  if (task->>'submissionMode'='results' and jsonb_typeof(fields)='array' and jsonb_array_length(fields) between 1 and 128
    and required_runs between 0 and 12 and work->'version'='3'
    and work->>'releaseId'=release_id and work->>'templateId'=template
    and work->>'confirmation' ~ '^[0-9a-f]{64}$'
    and (work ? 'pack')=coalesce((task->>'includeDefinition')::boolean,false)
    and jsonb_typeof(children)='array' and jsonb_array_length(children)<=32
    and jsonb_typeof(proofs)='array' and jsonb_array_length(proofs) between 1 and 12
    and work-array['version','referenceVersions','workflowId','revision','definitionHash','dependencies',
      'caseResults','releaseId','templateId','confirmation','pack']='{}') is not true then
    raise exception 'Invalid selected result receipt' using errcode='22023';
  end if;
  if work ? 'pack' then
    if ((work->'pack')-array['version','format','root','children']='{}'
      and work#>>'{pack,format}'='eduflow.workflow' and work#>'{pack,version}'='2'
      and jsonb_array_length(work#>'{pack,children}')=jsonb_array_length(children)) is not true then
      raise exception 'Invalid optional result definition' using errcode='22023';
    end if;
    perform private.check_definition_documents(work,false);
    if exists(select from jsonb_array_elements(children) c where not exists(
      select from jsonb_array_elements(work#>'{pack,children}') d
      where d#>'{definition,workflowId}'=c->'workflowId' and d#>'{definition,revision}'=c->'revision')) then
      raise exception 'Wrong result definition version' using errcode='22023';
    end if;
  end if;
  -- Check the graph of identities even when the definitions are private.
  if exists(
    with recursive versions as (
      select -1 as idx, work as v union all
      select (i-1)::int,child from jsonb_array_elements(children) with ordinality as c(child,i)
    ), edges as (
      select idx,(dep#>>'{}')::integer as target from versions v
        cross join lateral jsonb_array_elements(v.v->'dependencies') dep
    ), reachable(idx,target) as (
      select idx,target from edges union
      select r.idx,e.target from reachable r join edges e on r.target=e.idx
    )
    select from versions where (jsonb_typeof(v->'workflowId')='string' and v->>'workflowId' ~ '^[A-Za-z0-9_.:-]{1,160}$'
      and jsonb_typeof(v->'revision')='number' and v->>'revision' ~ '^[1-9][0-9]*$'
      and v->>'definitionHash' ~ '^[0-9a-f]{64}$' and jsonb_typeof(v->'dependencies')='array'
      and (idx=-1 or (v-array['workflowId','revision','definitionHash','dependencies']='{}'
        and exists(select from reachable r where r.idx=-1 and r.target=versions.idx)))) is not true
    union all select from versions group by v->'workflowId',v->'revision' having count(*)>1
    union all select from edges group by idx,target having count(*)>1
    union all select from reachable where idx=target or target<0 or target>=jsonb_array_length(children)
  ) then raise exception 'Invalid result version closure' using errcode='22023'; end if;

  select case when required_runs>0 then greatest(required_runs,jsonb_array_length(task->'cases'))
    else count(distinct f->>'caseId')::int end into expected from jsonb_array_elements(fields) f;
  if jsonb_array_length(proofs)<>expected or
    expected<>(select count(distinct (proof->>'runId')::uuid) from jsonb_array_elements(proofs) proof) or
    exists(select from jsonb_array_elements(task->'cases') sample where required_runs>0
      and not exists(select from jsonb_array_elements(proofs) proof where proof->'caseId'=sample->'id')) or
    exists(select from jsonb_array_elements(fields) f where
      (select count(*) from jsonb_array_elements(proofs) proof where proof->'caseId'=f->'caseId'
        and jsonb_typeof(proof->'output')='object')<>1)
    then raise exception 'Missing or duplicate case evidence' using errcode='22023'; end if;
  for item in select value from jsonb_array_elements(proofs) loop
    if (item-array['caseId','name','runId','revision','output']='{}' and item->'revision'=work->'revision'
      and exists(select from jsonb_array_elements(task->'cases') sample
        where sample->'id'=item->'caseId' and sample->'name'=item->'name')
      and (item->'output'='null' or (jsonb_typeof(item->'output')='object'
        and exists(select from jsonb_array_elements(fields) f where f->'caseId'=item->'caseId')
        and not exists(select from jsonb_array_elements(fields) f where f->'caseId'=item->'caseId'
          and f->'required'='true' and not (item->'output' ? (f->>'field')))))) is not true then
      raise exception 'Invalid case projection' using errcode='22023';
    end if;
    if item->'output'='null' then continue; end if;
    for field in select key,value from jsonb_each(item->'output') loop
      select f->>'type' into value_type from jsonb_array_elements(fields) f
        where f->'caseId'=item->'caseId' and f->>'field'=field.key;
      if (case when value_type='integer' then jsonb_typeof(field.value)='number' and field.value::text ~ '^-?[0-9]+$'
        when value_type='array' then jsonb_typeof(field.value)='array' and not exists(
          select from jsonb_array_elements(field.value) member where jsonb_typeof(member) not in ('string','boolean','number'))
        else value_type in ('number','boolean','string') and jsonb_typeof(field.value)=value_type end) is not true then
        raise exception 'Unapproved result field or type' using errcode='22023';
      end if;
    end loop;
  end loop;
end $$;
revoke all on function private.check_selected_results(jsonb,jsonb,text,text) from public,anon,authenticated,service_role;

create function private.guard_selected_class_results() returns trigger
language plpgsql security definer set search_path='' as $$
declare task jsonb; release_id text;
begin
  select r.requirements,r.id::text into task,release_id from public.class_task_deliveries d
    join public.class_task_releases r on r.id=d.release_id
    where d.id=new.delivery_id and r.requirements->>'submissionMode'='results' and d.started_at is not null for share of d,r;
  if not found then
    if new.artifact->'version'='3' then raise exception 'Unexpected result receipt' using errcode='22023'; end if;
    return new;
  end if;
  perform private.check_selected_results(task,new.artifact,task->>'workflowTemplateId',release_id);
  return new;
end $$;
revoke all on function private.guard_selected_class_results() from public,anon,authenticated,service_role;
create trigger guard_selected_class_results before insert on public.class_task_submissions
  for each row execute function private.guard_selected_class_results();

create function private.guard_selected_platform_results() returns trigger
language plpgsql security definer set search_path='' as $$
declare task public.course_assignments; snapshot jsonb:=new.response->'workflowSnapshot';
  work jsonb:=snapshot->'selectedResults'; edition text;
begin
  select a.* into task from public.practice_tasks(new.user_id,new.course_id) a
    where a.id=new.assignment_id and a.practice_settings->>'submissionMode'='results';
  if not found then
    if snapshot->>'delivery'='results' or work is not null then
      raise exception 'Unexpected result projection' using errcode='PT409';
    end if;
    return new;
  end if;
  select coalesce(e.revision,c.revision) into edition from public.courses c
    left join lateral public.platform_course_editions(new.user_id,array[new.course_id]) e on true
    where c.id=new.course_id and c.lifecycle='published' for share of c;
  perform from public.user_assignment_states where user_id=new.user_id and course_id=new.course_id
    and assignment_id=new.assignment_id and status in ('started','needs_revision') and started_at is not null for share;
  if not found then raise exception 'assignment_not_started' using errcode='PT409'; end if;
  if (new.action_run_id is null and task.mode='workflow' and new.response->>'kind'='workflow'
    and new.response->>'submissionMode'='conversation'
    and new.response-array['kind','runId','submissionMode','workflowSnapshot','practiceInputs']='{}'
    and snapshot-array['delivery','origin','workflowId','name','revision','definitionHash','selectedResults']='{}'
    and snapshot->>'delivery'='results' and snapshot->>'origin'='browser' and snapshot->>'name'='工作流'
    and snapshot->'workflowId'=work->'workflowId' and snapshot->'revision'=work->'revision'
    and snapshot->'definitionHash'=work->'definitionHash' and new.response->'runId'=work#>'{caseResults,-1,runId}'
    and (work->>'workflowId'=task.workflow_template_id or new.response#>>'{practiceInputs,workflow}' is not null)) is not true then
    raise exception 'Unexpected result contents' using errcode='PT409';
  end if;
  perform private.check_selected_results(task.practice_settings,work,task.workflow_template_id,edition);
  return new;
end $$;
revoke all on function private.guard_selected_platform_results() from public,anon,authenticated,service_role;
create trigger guard_selected_platform_results before insert on public.learning_attempts
  for each row execute function private.guard_selected_platform_results();

-- Keep immutable UPDATE and digest behavior for all historical rows. The
-- separate definer trigger validates the new projection under the release lock.
do $$
declare body text; marker text;
begin
  body:=pg_get_functiondef('public.classwork_review_guard()'::regprocedure);
  marker:='if task->>''mode''=''instruction'' then';
  if strpos(body,marker)=0 then raise exception 'Unexpected classwork guard'; end if;
  execute replace(body,marker,$new$
  if task->>'submissionMode'='results' then
    if (new.runs='[]' and new.metrics='{}' and new.artifact->'version'='3') is not true then
      raise exception 'Expected selected result receipt' using errcode='22023';
    end if;
    new.artifact_digest:=encode(sha256(convert_to(new.artifact::text,'UTF8')),'hex');
    return new;
  end if;
  if task->>'mode'='instruction' then$new$);

  -- A referenced version is checked at submission, not granted to a reader.
  body:=pg_get_functiondef('public.submitted_practice_outputs(uuid,uuid)'::regprocedure);
  marker:='where s.id=p_submission and';
  if strpos(body,marker)=0 then raise exception 'Unexpected class reference reader'; end if;
  execute replace(body,marker,$new$where s.id=p_submission
    and coalesce(r.requirements->>'submissionMode','') not in ('definition','results') and$new$);

  body:=pg_get_functiondef('public.platform_submitted_inputs(uuid,uuid)'::regprocedure);
  marker:='where a.id=p_attempt and';
  if strpos(body,marker)=0 then raise exception 'Unexpected platform reference reader'; end if;
  execute replace(body,marker,$new$where a.id=p_attempt
    and coalesce(a.response#>>'{workflowSnapshot,delivery}','') not in ('definition','results') and$new$);
end $$;
