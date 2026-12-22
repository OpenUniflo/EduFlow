-- A platform practice has no classroom, delivery or round. Its own scope keeps
-- output ownership stable per learner, published course version and task terms.
create table private.platform_output_scopes(
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null unique default gen_random_uuid(),
  student_id uuid not null references auth.users(id),
  course_id text not null,
  edition text not null,
  task_id text not null,
  terms jsonb not null,
  terms_digest text generated always as (md5(terms::text)) stored,
  unique(student_id,course_id,edition,task_id,terms_digest),
  unique(id,release_id)
);
alter table private.platform_output_scopes enable row level security;
revoke all on private.platform_output_scopes from public,anon,authenticated,service_role;

-- Class rows keep their original FKs through generated class-only columns.
-- Install and validate both replacements before removing either narrower FK.
alter table private.practice_output_bodies
  add column platform_id uuid references private.platform_output_scopes(id),
  add column class_delivery uuid generated always as
    (case when platform_id is null then delivery_id end) stored references public.class_task_deliveries(id),
  add constraint body_scope_matches check(platform_id is null or platform_id=delivery_id);
alter table private.practice_outputs
  add column platform_id uuid,
  add column class_release uuid generated always as
    (case when platform_id is null then release_id end) stored references public.class_task_releases(id),
  add constraint version_scope_matches check(platform_id is null or platform_id=delivery_id),
  add foreign key(platform_id,release_id) references private.platform_output_scopes(id,release_id);
alter table private.practice_output_bodies drop constraint practice_output_bodies_delivery_id_fkey;
alter table private.practice_outputs drop constraint practice_outputs_release_id_fkey;

create function public.open_platform_outputs(p_actor uuid,p_course text,p_task text)
returns table(id uuid,release_id uuid) language plpgsql security definer set search_path='' as $$
declare v_edition text; v_terms jsonb;
begin
  select c.revision into v_edition from public.courses c join public.course_assignments a on a.course_id=c.id
    join public.user_assignment_states u on u.course_id=c.id and u.assignment_id=a.id and u.user_id=p_actor
    where c.id=p_course and a.id=p_task and c.lifecycle='published' and not c.class_scoped
      and c.course_type='standard' and a.output_contract is not null and u.started_at is not null
    for share of c,a,u;
  if not found then raise insufficient_privilege; end if;
  v_terms:=private.current_practice_terms(p_course,p_task);
  insert into private.platform_output_scopes(student_id,course_id,task_id,edition,terms)
    values(p_actor,p_course,p_task,v_edition,v_terms) on conflict do nothing;
  return query select s.id,s.release_id from private.platform_output_scopes s
    where s.student_id=p_actor and s.course_id=p_course and s.task_id=p_task
      and s.edition=v_edition and s.terms=v_terms;
end $$;
revoke all on function public.open_platform_outputs(uuid,text,text) from public,anon,authenticated;
grant execute on function public.open_platform_outputs(uuid,text,text) to service_role;

create view private.available_output_tasks as
  select d.id,d.student_id,d.release_id,r.course_id,r.task_id,r.requirements->>'title' title,
    r.requirements->'outputContract' contract,false platform,
    jsonb_build_array('class',r.class_id,r.course_id,r.draft_revision,rounds.ordinal) scope
  from public.visible_class_deliveries d join public.class_task_releases r on r.id=d.release_id
  join public.class_task_rounds rounds on rounds.round_id=r.round_id
  join public.class_course_access a on a.student_id=d.student_id
    and (a.class_id,a.course_id,a.revision)=(r.class_id,r.course_id,r.draft_revision)
  union all
  select s.id,s.student_id,s.release_id,s.course_id,s.task_id,a.title,a.output_contract,true,
    jsonb_build_array('platform',s.course_id,s.edition)
  from private.platform_output_scopes s join public.courses c on c.id=s.course_id and c.revision=s.edition
  join public.course_assignments a on a.course_id=c.id and a.id=s.task_id
  where c.lifecycle='published' and c.course_type='standard' and not c.class_scoped
    and s.terms=private.current_practice_terms(s.course_id,s.task_id);
revoke all on private.available_output_tasks from public,anon,authenticated,service_role;

create function private.lock_output_task(p_actor uuid,p_delivery uuid,p_release uuid)
returns private.available_output_tasks language plpgsql security definer set search_path='' as $$
declare task private.available_output_tasks;
begin
  perform 1 from private.platform_output_scopes s join public.courses c on c.id=s.course_id
    where s.id=p_delivery and s.student_id=p_actor and s.release_id=p_release for update of s for share of c;
  if not found then
    perform 1 from public.class_task_deliveries d where d.id=p_delivery and d.student_id=p_actor
      and d.release_id=p_release and d.started_at is not null for update;
    if not found then raise insufficient_privilege; end if;
    perform 1 from public.class_course_access a join public.class_task_releases r
      on (a.class_id,a.course_id,a.revision)=(r.class_id,r.course_id,r.draft_revision)
      where a.student_id=p_actor and r.id=p_release for key share of a;
    if not found then raise insufficient_privilege; end if;
  end if;
  select * into task from private.available_output_tasks t where t.id=p_delivery and t.student_id=p_actor and t.release_id=p_release;
  if not found then raise insufficient_privilege; end if;
  return task;
end $$;
revoke all on function private.lock_output_task(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.save_practice_output(p_actor uuid,p_delivery uuid,p_release uuid,
  p_output text,p_request uuid,p_body jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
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
  select item into declaration from jsonb_array_elements(task.contract->'outputs') item
    where item->>'id'=p_output;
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
end $$;

create or replace function public.practice_outputs_for(p_actor uuid,p_delivery uuid,p_release uuid,p_snapshot uuid default null)
returns table(id uuid,delivery_id uuid,task_id text,output_id text,version int,created_at timestamptz,
  digest text,body jsonb)
language sql stable security definer set search_path='' as $$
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
      where ref->>'taskId'=source.task_id and ref->>'outputId'=o.output_id))
  order by o.created_at desc,o.id
$$;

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

create or replace function public.revoke_practice_output(p_actor uuid,p_delivery uuid,p_release uuid,p_snapshot uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  update private.practice_outputs o set revoked_at=coalesce(o.revoked_at,clock_timestamp())
    from private.available_output_tasks d
    where d.id=p_delivery and d.student_id=p_actor and d.release_id=p_release
      and o.delivery_id=d.id and o.release_id=d.release_id and o.id=p_snapshot;
  if not found then raise insufficient_privilege; end if;
end $$;

create or replace function public.practice_output_trace(p_actor uuid,p_delivery uuid,p_release uuid,p_snapshot uuid)
returns table(id uuid,title text,version int,source_id uuid,input text,basis text)
language sql stable security definer set search_path='' as $$
  with recursive reachable(snapshot) as (
    select o.id from public.practice_outputs_for(p_actor,p_delivery,p_release,p_snapshot) o
      where o.id=p_snapshot
    union
    select l.source_id from reachable x
      join private.practice_output_links l on l.result_id=x.snapshot
      join private.practice_outputs o on o.id=l.source_id and o.revoked_at is null
      join private.available_output_tasks d on d.id=o.delivery_id and d.release_id=o.release_id and d.student_id=p_actor
  )
  select o.id,r.title,o.version,l.source_id,l.input,l.basis
    from reachable x join private.practice_outputs o on o.id=x.snapshot
    join private.available_output_tasks r on r.id=o.delivery_id and r.release_id=o.release_id and r.student_id=p_actor
    left join private.practice_output_links l on l.result_id=o.id and l.source_id in (select snapshot from reachable)
    order by o.created_at desc,o.id,l.input
$$;


create function public.platform_output_task(p_actor uuid,p_delivery uuid)
returns table(course_id text,task_id text,release_id uuid,contract jsonb)
language sql stable security definer set search_path='' as $$
  select t.course_id,t.task_id,t.release_id,t.contract from private.available_output_tasks t
    where t.platform and t.id=p_delivery and t.student_id=p_actor
$$;
revoke all on function public.platform_output_task(uuid,uuid) from public,anon,authenticated;
grant execute on function public.platform_output_task(uuid,uuid) to service_role;

create table private.platform_submission_inputs(
  attempt_id uuid not null references public.learning_attempts(id) on delete cascade,
  input text not null,
  snapshot_id uuid not null references private.practice_outputs(id),
  primary key(attempt_id,input)
);
alter table private.platform_submission_inputs enable row level security;
revoke all on private.platform_submission_inputs from public,anon,authenticated,service_role;

-- The attempt and its immutable selection commit together, including requests
-- originating outside the practice page. Never substitute another version.
create function private.pin_platform_inputs() returns trigger
language plpgsql security definer set search_path='' as $$
declare refs jsonb; chosen jsonb; item record; target private.available_output_tasks;
begin
  select a.output_contract->'references' into refs from public.course_assignments a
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
      where link->>'input'=item.key and link->>'taskId'=o.task_id and link->>'outputId'=o.output_id
        and o.delivery_id<>target.id and
        case new.response->>'kind'
          when 'answer' then o.body->>'type'='text' and strpos(new.response->>'text',o.body->>'value')>0
          when 'workflow' then o.body->>'type'<>'workflow' or
            new.response#>>'{workflowSnapshot,workflowId}'='linked-'||target.id::text||'-'||o.id::text
          else false end)
      then raise exception 'Invalid output selection' using errcode='PT409'; end if;
    insert into private.platform_submission_inputs values(new.id,item.key,item.value::uuid);
  end loop;
  return new;
end $$;
revoke all on function private.pin_platform_inputs() from public,anon,authenticated,service_role;
create trigger pin_platform_inputs after insert on public.learning_attempts
  for each row execute function private.pin_platform_inputs();

-- Metadata and bodies are returned only for references included in this attempt.
create function public.platform_submitted_inputs(p_actor uuid,p_attempt uuid)
returns table(input text,version integer,output_id text,task_id text,body jsonb)
language sql stable security definer set search_path='' as $$
  select ref.input,o.version,o.output_id,s.task_id,b.body
  from private.platform_submission_inputs ref join public.learning_attempts a on a.id=ref.attempt_id
  join private.practice_outputs o on o.id=ref.snapshot_id
  join private.platform_output_scopes s on s.id=o.platform_id and s.student_id=a.user_id and s.course_id=a.course_id
  join public.courses c on c.id=a.course_id
  join private.practice_output_bodies b on b.delivery_id=o.delivery_id and b.digest=o.digest
  where a.id=p_attempt and (a.user_id=p_actor or (a.withdrawn_at is null and exists(
    select from public.profiles p where p.id=p_actor and
      (p.role='admin' or p.role='teacher' and c.author_user_id=p_actor))))
  order by ref.input
$$;
revoke all on function public.platform_submitted_inputs(uuid,uuid) from public,anon,authenticated;
grant execute on function public.platform_submitted_inputs(uuid,uuid) to service_role;
notify pgrst,'reload schema';
