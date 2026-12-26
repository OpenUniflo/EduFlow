-- Only explicitly configured deliveries opt in. Older class releases and
-- platform editions keep their original interpretation, including retries.
create function private.submission_references(links jsonb, delivery text) returns jsonb
language sql immutable set search_path='' as $$
  select case when delivery='definition' then coalesce((
    select jsonb_agg(link) from jsonb_array_elements(links) link where link->>'input'='workflow'
  ),'[]'::jsonb) else links end
$$;
revoke all on function private.submission_references(jsonb,text) from public,anon,authenticated,service_role;

-- The API validates the complete portable V2 graph. Under the existing
-- submission lock constrain the persisted projection to the same identities
-- and fixed references, with no runtime fields or extra documents.
create function private.check_definition_documents(work jsonb, platform boolean) returns void
language plpgsql immutable set search_path='' as $$
declare
  root jsonb:=case when platform then work->'definition' else work#>'{pack,root,definition}' end;
  children jsonb:=case when platform then coalesce(work->'references','[]') else work#>'{pack,children}' end;
  doc jsonb;
  def jsonb;
begin
  if (jsonb_typeof(root)='object' and root->'workflowId'=work->'workflowId' and root->'revision'=work->'revision'
      and jsonb_typeof(children)='array' and jsonb_array_length(children)<=32) is not true then
    raise exception 'Invalid definition root' using errcode='22023';
  end if;
  for doc in select value from jsonb_array_elements(children || jsonb_build_array(
      case when platform then work else work#>'{pack,root}' end)) loop
    def:=doc->'definition';
    if (jsonb_typeof(def)='object' and def->>'schemaVersion'='2.0'
      and jsonb_typeof(def->'workflowId')='string' and length(def->>'workflowId') between 1 and 160
      and jsonb_typeof(def->'revision')='number' and def->>'revision' ~ '^[1-9][0-9]*$'
      and jsonb_typeof(def->'nodes')='array' and jsonb_typeof(def->'transitions')='array'
      and def-array['schemaVersion','workflowId','revision','name','description','inputSchema','outputSchema',
        'state','entryNodeId','nodes','transitions','outputBindings','policy','requiredCapabilities']='{}'
      and case when platform then
        doc->'workflowId'=def->'workflowId' and doc->'revision'=def->'revision' and doc->'name'=def->'name'
        and doc->>'definitionHash' ~ '^[0-9a-f]{64}$'
        and (doc=work or (doc->>'environmentRef'='browser'
          and doc-array['workflowId','revision','name','definitionHash','definition','environmentRef']='{}'))
      else
        doc-array['definition','editor','resourceHints']='{}' and doc->'resourceHints'='[]'
        and doc#>'{editor,workflowId}'=def->'workflowId' and doc#>'{editor,definitionRevision}'=def->'revision'
        and (doc->'editor')-array['schemaVersion','workflowId','editorRevision','definitionRevision','nodes','edges']='{}'
      end) is not true then
      raise exception 'Invalid frozen definition' using errcode='22023';
    end if;
  end loop;
  if exists (
    with recursive docs as (
      select root as definition union all select child->'definition' from jsonb_array_elements(children) child
    ), reachable(id,revision) as (
      select root->'workflowId',root->'revision'
      union
      select node#>'{config,workflowRef,workflowId}',node#>'{config,workflowRef,revision}'
      from reachable r join docs d on d.definition->'workflowId'=r.id and d.definition->'revision'=r.revision
      cross join lateral jsonb_array_elements(d.definition->'nodes') node where node->>'type'='core.subgraph'
    )
    select from reachable r full join docs d
      on d.definition->'workflowId'=r.id and d.definition->'revision'=r.revision
    group by r.id,r.revision having r.id is null or count(d.definition)<>1
  ) then raise exception 'Missing or unrelated fixed definition' using errcode='22023'; end if;
end $$;
revoke all on function private.check_definition_documents(jsonb,boolean) from public,anon,authenticated,service_role;

create function private.guard_definition_attempt() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  task public.course_assignments;
  work jsonb:=new.response->'workflowSnapshot';
  edition text;
begin
  select a.* into task from public.practice_tasks(new.user_id,new.course_id) a
    where a.id=new.assignment_id and a.practice_settings->>'submissionMode'='definition';
  if not found then
    if work->>'delivery'='definition' then raise exception 'Unexpected definition' using errcode='PT409'; end if;
    return new;
  end if;
  select coalesce(e.revision,c.revision) into edition from public.courses c
    left join lateral public.platform_course_editions(new.user_id,array[new.course_id]) e on true
    where c.id=new.course_id and c.lifecycle='published' for share of c;
  if (task.mode='workflow' and task.practice_settings->'minimumRuns'='0'
    and new.response->>'kind'='workflow' and new.response->>'submissionMode'='conversation'
    and new.response-array['kind','submissionMode','workflowSnapshot','practiceInputs']='{}'
    and work->>'delivery'='definition' and work->>'origin'='browser'
    and work->>'courseRevision'=edition and work->>'templateId'=task.workflow_template_id
    and (work->>'workflowId'=task.workflow_template_id or new.response#>>'{practiceInputs,workflow}' is not null)
    and work->>'confirmation' ~ '^[0-9a-f]{64}$'
    and work-array['delivery','origin','workflowId','templateId','courseRevision','actionRunId','revision',
      'name','definition','definitionHash','references','confirmation']='{}') is not true then
    raise exception 'Definition delivery changed' using errcode='PT409';
  end if;
  if work ? 'actionRunId' then
    perform from public.edge_action_runs where id=(work->>'actionRunId')::uuid and user_id=new.user_id
      and course_id=new.course_id and assignment_id=new.assignment_id and status='in_progress' for share;
  else
    perform from public.user_assignment_states where user_id=new.user_id and course_id=new.course_id
      and assignment_id=new.assignment_id and status in ('started','needs_revision') and started_at is not null for share;
  end if;
  if not found then raise exception 'assignment_not_started' using errcode='PT409'; end if;
  perform private.check_definition_documents(work,true);
  return new;
end $$;
revoke all on function private.guard_definition_attempt() from public,anon,authenticated,service_role;
create trigger guard_definition_attempt before insert on public.learning_attempts
  for each row execute function private.guard_definition_attempt();

-- Reuse the existing submission transactions. Only an upstream workflow
-- copied into a definition participates in authorization and attribution.
do $$
declare body text; marker text;
begin
  body:=pg_get_functiondef('private.pin_platform_inputs()'::regprocedure);
  marker:='select a.output_contract->''references'' into refs';
  if strpos(body,marker)=0 then raise exception 'Unexpected platform input guard'; end if;
  execute replace(body,marker,$new$
    select private.submission_references(a.output_contract->'references',a.practice_settings->>'submissionMode') into refs$new$);

  body:=pg_get_functiondef('public.submit_with_practice_outputs(uuid,uuid,uuid,uuid,jsonb,jsonb)'::regprocedure);
  marker:='select r.requirements#>''{outputContract,references}'' into refs';
  if strpos(body,marker)=0 then raise exception 'Unexpected class input guard'; end if;
  execute replace(body,marker,$new$
    select private.submission_references(r.requirements#>'{outputContract,references}',r.requirements->>'submissionMode') into refs$new$);
end $$;

create function private.guard_class_definition() returns trigger
language plpgsql security definer set search_path='' as $$
declare task jsonb;
begin
  select r.requirements into task from public.class_task_deliveries d
    join public.class_task_releases r on r.id=d.release_id
    where d.id=new.delivery_id and r.requirements->>'submissionMode'='definition' for share of d,r;
  if not found then return new; end if;
  if (task->'minimumRuns'='0' and new.artifact->'version'='1' and
      new.artifact-array['version','workflowId','revision','pack']='{}' and
      (new.artifact->'pack')-array['version','format','root','children']='{}') is not true then
    raise exception 'Expected definition without run data' using errcode='22023';
  end if;
  perform private.check_definition_documents(new.artifact,false);
  return new;
end $$;
revoke all on function private.guard_class_definition() from public,anon,authenticated,service_role;
create trigger guard_class_definition before insert on public.class_task_submissions
  for each row execute function private.guard_class_definition();
