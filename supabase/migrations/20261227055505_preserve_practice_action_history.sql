-- Retiring a task removes an executor from the new edition, not its history.
-- Validate both composite references against the existing immutable identities
-- before replacing either of the old live-row references.
alter table public.course_action_bindings
  add constraint action_binding_identity foreign key (course_id, assignment_id)
  references private.assignment_identities(course_id, id) on delete restrict;
alter table public.edge_action_runs
  add constraint action_run_identity foreign key (course_id, assignment_id)
  references private.assignment_identities(course_id, id) on delete restrict;
alter table public.course_action_bindings drop constraint action_binding_assignment;
alter table public.edge_action_runs drop constraint action_run_assignment;

-- Use the existing executor lock before taking any template/binding row locks.
-- Publishing and learner commands take its shared side and then the individual
-- course row, so different courses and concurrent learners can make progress.
create function private.lock_action_configuration() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('artifact-practice-bindings',0));
  return null;
end $$;
revoke all on function private.lock_action_configuration() from public,anon,authenticated,service_role;
create trigger lock_action_configuration before insert or update or delete on public.knowledge_edge_actions
  for each statement execute function private.lock_action_configuration();
create trigger lock_action_configuration before insert or update or delete on public.course_action_bindings
  for each statement execute function private.lock_action_configuration();

-- A retained identity alone is never an execution grant. New references must
-- still point at live work. An existing disabled binding may remain historical.
create function private.guard_action_assignment() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.assignment_id is not null and
    (tg_op='INSERT' or new.assignment_id is distinct from old.assignment_id
      or new.course_id is distinct from old.course_id
      or (tg_table_name='edge_action_runs' and to_jsonb(new)->>'status' in ('selected','in_progress'))
      or (tg_table_name='course_action_bindings' and to_jsonb(new)->'available'='true'::jsonb))
    and not exists(select from public.course_assignments t
      where t.course_id=new.course_id and t.id=new.assignment_id) then
    raise check_violation using message='practice_action_target_missing';
  end if;
  return new;
end $$;
revoke all on function private.guard_action_assignment() from public,anon,authenticated,service_role;
create trigger live_action_assignment before insert or update on public.edge_action_runs
  for each row execute function private.guard_action_assignment();
create trigger live_action_assignment before insert or update on public.course_action_bindings
  for each row execute function private.guard_action_assignment();

-- Changing a template or binding revises the immutable execution snapshot.
-- Only a completed/cancelled run can release its claim on that configuration.
create function private.guard_running_practice() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if old is distinct from new and exists(
    select from public.edge_action_runs r where r.assignment_id is not null and r.status in ('selected','in_progress')
    and case when tg_table_name='course_action_bindings' then r.binding_id=old.id else r.action_id=old.id end
  ) then raise check_violation using message='practice_action_in_use'; end if;
  return new;
end $$;
revoke all on function private.guard_running_practice() from public,anon,authenticated,service_role;
create trigger running_practice before update on public.course_action_bindings
  for each row execute function private.guard_running_practice();
create trigger running_practice before update on public.knowledge_edge_actions
  for each row execute function private.guard_running_practice();

-- Both live and frozen executions use this pure predicate. It is executable
-- by the existing invoker commands without granting access to private tables.
-- Optional references need no selection. An Action never picks a saved output.
create function public.supports_action_practice(task_mode text, experience jsonb, contract jsonb)
returns boolean language sql immutable security invoker set search_path='' as $$
  select coalesce(task_mode<>'workflow' and coalesce(experience->>'type','answer') in ('answer','code')
    and case when contract is null or contract='null'::jsonb then true
      when jsonb_typeof(contract->'references')='array' then not exists(
        select from jsonb_array_elements(contract->'references') link where link->'required' is distinct from 'false'::jsonb)
      else false end,false)
$$;
revoke all on function public.supports_action_practice(text,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.supports_action_practice(text,jsonb,jsonb) to service_role;

-- Scope checks to the affected course, or to all bindings of the one edited
-- global action. A retired task in a different course cannot block this draft.
create function private.check_practice_executors(course_ref text, action_ref uuid default null)
returns void language plpgsql security invoker set search_path='' as $$
declare
  problem record;
  task_title text;
begin
  select b.course_id,b.assignment_id,a.title as action_title,n.title as point_title,
    t.title as task_title,running.present as in_use,
    t.id is not null and public.supports_action_practice(t.mode,t.experience,null)
      and not public.supports_action_practice(t.mode,t.experience,t.output_contract) as needs_input
  into problem
  from public.course_action_bindings b
  join public.knowledge_edge_actions a on a.id=b.action_id
  left join public.knowledge_edges e on e.id=a.edge_id
  left join public.knowledge_nodes n on n.id=coalesce(a.node_id,e.target_node_id)
  left join public.course_assignments t on t.course_id=b.course_id and t.id=b.assignment_id
  left join lateral (
    select true as present from public.edge_action_runs r where r.binding_id=b.id
      and r.assignment_id is not null and r.status in ('selected','in_progress') limit 1
  ) running on true
  where (course_ref is null or b.course_id=course_ref) and (action_ref is null or b.action_id=action_ref)
    and a.type='practice_task' and ((a.status='active' and b.available) or running.present)
    and (a.status<>'active' or not b.available or b.micro_path_id is not null or t.id is null
      or not public.supports_action_practice(t.mode,t.experience,t.output_contract)
      or not exists(select from public.assignment_coverages x
        where x.course_id=b.course_id and x.assignment_id=b.assignment_id and x.node_id=n.id))
  order by running.present desc nulls last,b.course_id,b.id limit 1;
  if found then
    task_title:=problem.task_title;
    if task_title is null then
      select task->>'title' into task_title from public.course_authoring_drafts d
      cross join lateral jsonb_array_elements(d.payload#>'{previewRuntime,assignments}') task
      where d.course_id=problem.course_id and task->>'id'=problem.assignment_id limit 1;
    end if;
    if task_title is null then
      select original->>'title' into task_title
      from public.courses c join private.platform_editions e on e.course_id=c.id and e.revision=c.revision
      cross join lateral jsonb_array_elements(e.content->'course_assignments') original
      where c.id=problem.course_id and original->>'id'=problem.assignment_id limit 1;
    end if;
    raise check_violation using
      message=case when problem.needs_input then 'practice_action_input_required'
        when problem.in_use then 'practice_action_in_use' else 'practice_action_target_missing' end,
      detail=jsonb_build_object('task',left(task_title,160),'point',left(problem.point_title,160),
        'action',left(problem.action_title,160))::text;
  end if;

  if exists(
    select from public.course_action_bindings b join public.knowledge_edge_actions a on a.id=b.action_id
    where (course_ref is null or b.course_id=course_ref) and b.available
      and a.status='active' and a.type='practice_task'
    group by b.course_id,b.assignment_id
    having (action_ref is null or bool_or(b.action_id=action_ref))
      and count(distinct public.capability_scope_key(a.edge_id,a.node_id))>1
  ) then raise check_violation using message='practice_action_scope_conflict'; end if;
end $$;
revoke all on function private.check_practice_executors(text,uuid) from public,anon,authenticated,service_role;

-- These constraint triggers are immediate for ordinary writes. The two
-- replace-all commands below defer them only across their reconstruction.
create or replace function public.validate_artifact_practice_bindings() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  course_ref text;
  action_ref uuid;
begin
  if tg_table_name='knowledge_edge_actions' then
    action_ref:=new.id;
  elsif tg_table_name='courses' then
    course_ref:=new.id;
  elsif tg_table_name<>'micro_learning_paths' then
    course_ref:=case when tg_op='DELETE' then old.course_id else new.course_id end;
    if tg_op='UPDATE' and old.course_id is distinct from new.course_id then
      perform private.check_practice_executors(old.course_id);
    end if;
    if tg_table_name='course_action_bindings' then action_ref:=new.action_id; end if;
  end if;
  if tg_table_name<>'micro_learning_paths' then
    perform private.check_practice_executors(course_ref,action_ref);
  end if;
  if tg_table_name in ('knowledge_edge_actions','course_action_bindings','micro_learning_paths') and exists(
    select from public.course_action_bindings b join public.knowledge_edge_actions a on a.id=b.action_id
    where (course_ref is null or b.course_id=course_ref) and (action_ref is null or b.action_id=action_ref)
      and b.available and a.status='active' and a.node_id is not null and a.type='micro_learning'
      and (b.assignment_id is not null or not exists(select from public.micro_learning_paths p
        where p.id=b.micro_path_id and p.knowledge_id=a.node_id and (p.course_id is null or p.course_id=b.course_id)))
  ) then raise check_violation using message='Node Action executor must cover its exact Knowledge'; end if;
  return null;
end $$;
revoke all on function public.validate_artifact_practice_bindings() from public,anon,authenticated,service_role;
drop trigger artifact_practice_assignment_guard on public.course_assignments;
create constraint trigger artifact_practice_assignment_guard after insert or update or delete on public.course_assignments
  deferrable initially immediate for each row execute function public.validate_artifact_practice_bindings();
create trigger restored_course_executors after update of lifecycle on public.courses
  for each row when (new.lifecycle='published' and old.lifecycle is distinct from new.lifecycle)
  execute function public.validate_artifact_practice_bindings();

-- Current task and exact Action target are checked by the existing live
-- executor gate. Other evaluation points and hard task prerequisites are
-- teaching requirements of the learner's own issued edition. Keep that
-- distinction even after a later publication changes the same task ID.
do $$
declare
  body text:=pg_get_functiondef('public.require_action_execution_conditions(uuid,text,uuid,uuid,uuid)'::regprocedure);
  head text:='  if a.type=''practice_task'' then';
  coverage text:='if exists(select 1 from assignment_coverages c left join knowledge_nodes n';
  executor text:='mode<>''workflow'' and coalesce(experience->>''type'',''answer'')<>''workflow''';
  requirements text:='if exists(select 1 from assignment_dependencies d where d.course_id=p_course_id';
  accepted text:='not exists(select 1 from user_assignment_states s where s.user_id=p_user_id and s.course_id=p_course_id and s.assignment_id=d.source_assignment_id and s.status=''accepted'')';
begin
  if strpos(body,head)=0 or strpos(body,coverage)=0 or strpos(body,requirements)=0 or strpos(body,'target_id text;')=0
    or strpos(body,executor)=0 or strpos(body,accepted)=0
    then raise exception 'Unexpected practice teaching requirements'; end if;
  body:=replace(body,'target_id text;','target_id text; original jsonb; issued_revision text;');
  body:=replace(body,executor,'public.supports_action_practice(mode,experience,output_contract)');
  body:=replace(body,accepted,$effective$case when exists(select from public.courses course
          where course.id=p_course_id and course.course_type='standard' and not course.class_scoped)
        then not exists(select from public.learner_practice_facts(p_user_id,array[p_course_id]) proof
          where proof.course_id=p_course_id and proof.assignment_id=d.source_assignment_id
            and proof.matched and proof.attempt_present and proof.result_outcome='passed' and proof.state_status='accepted'
            and (proof.task_term is null or proof.task_term in ('accepted','submitted'))
            and (proof.attempt_term is null or proof.attempt_term in ('accepted','submitted'))
            and (proof.task_term is null or proof.attempt_term is null or proof.task_term=proof.attempt_term)
            and (proof.task_term is not null or proof.attempt_term is not null or proof.original_platform))
        else $effective$||accepted||' end');
  body:=replace(body,head,head||$source$
    select edition.content,edition.revision into original,issued_revision
      from public.platform_course_editions(p_user_id,array[p_course_id]) edition where edition.course_id=p_course_id;
    if found and (
      original#>>'{courses,id}' is distinct from p_course_id
      or original#>>'{courses,revision}' is distinct from issued_revision
      or jsonb_typeof(original->'course_assignments') is distinct from 'array'
      or jsonb_typeof(original->'assignment_coverages') is distinct from 'array'
      or jsonb_typeof(original->'assignment_dependencies') is distinct from 'array'
    ) then raise check_violation using message='Practice edition unavailable'; end if;
    if original is not null and (
      not exists(select from jsonb_array_elements(original->'course_assignments') t
        where t->>'course_id'=p_course_id and t->>'id'=b.assignment_id and public.supports_action_practice(
          t->>'mode',t->'experience',t->'output_contract'))
      or not exists(select from jsonb_array_elements(original->'assignment_coverages') x
        where x->>'course_id'=p_course_id and x->>'assignment_id'=b.assignment_id and x->>'node_id'=target_id)
    ) then raise check_violation using message='Original practice target unavailable'; end if;$source$);
  body:=replace(body,coverage,$points$if exists(select 1 from (
        select live.course_id,live.assignment_id,live.node_id from public.assignment_coverages live
          where original is null and live.course_id=p_course_id and live.assignment_id=b.assignment_id
        union all
        select * from jsonb_to_recordset(original->'assignment_coverages')
          as issued(course_id text,assignment_id text,node_id text)
      ) c left join knowledge_nodes n$points$);
  body:=replace(body,requirements,$gates$if exists(select 1 from (
        select live.course_id,live.target_assignment_id,live.source_assignment_id,live.strength
          from public.assignment_dependencies live where original is null
            and live.course_id=p_course_id and live.target_assignment_id=b.assignment_id
        union all
        select * from jsonb_to_recordset(original->'assignment_dependencies')
          as issued(course_id text,target_assignment_id text,source_assignment_id text,strength text)
      ) d where d.course_id=p_course_id$gates$);
  execute body;
end $$;

-- A selected run may predate a learner's first pinned start. Without a
-- confirmed personal edition we cannot substitute the new set of requirements
-- for the original one. Compare only execution kind and actual gates, not
-- chapter order, labels, coverage row IDs, or unrelated tasks.
create function private.unpinned_practice_requirements(course_ref text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_object_agg(t.id,jsonb_build_object(
    'kind',coalesce(t.experience->>'type','answer'),
    'points',(select jsonb_agg(distinct x.node_id order by x.node_id)
      from public.assignment_coverages x where x.course_id=t.course_id and x.assignment_id=t.id),
    'requires',(select jsonb_agg(distinct d.source_assignment_id order by d.source_assignment_id)
      from public.assignment_dependencies d where d.course_id=t.course_id and d.target_assignment_id=t.id and d.strength='hard')
  )),'{}')
  from public.course_assignments t where t.course_id=course_ref and exists(
    select from public.edge_action_runs r where r.course_id=t.course_id and r.assignment_id=t.id
      and r.status in ('selected','in_progress') and not exists(
        select from private.platform_enrollments enrollment
          where enrollment.course_id=r.course_id and enrollment.student_id=r.user_id))
$$;
revoke all on function private.unpinned_practice_requirements(text) from public,anon,authenticated,service_role;

create function private.verify_unpinned_practice(course_ref text, prior jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  after_release jsonb;
  task_title text;
begin
  if prior='{}' then return; end if;
  after_release:=private.unpinned_practice_requirements(course_ref);
  if prior is distinct from after_release then
    select t.title into task_title from public.course_assignments t where t.course_id=course_ref
      and prior->t.id is distinct from after_release->t.id order by t.id limit 1;
    raise check_violation using message='practice_action_in_use',detail=jsonb_build_object('task',task_title)::text;
  end if;
end $$;
revoke all on function private.verify_unpinned_practice(text,jsonb) from public,anon,authenticated,service_role;

-- The only application binding writer rechecks the actor and locks the
-- published course before choosing the executor. It never consumes browser
-- identities, version stamps or an assertion of course ownership.
create function public.save_owned_action_binding(p_actor uuid,p_binding jsonb)
returns public.course_action_bindings language plpgsql security definer set search_path='' as $$
declare
  ref public.course_action_bindings;
  saved public.course_action_bindings;
  action_type text;
begin
  perform pg_advisory_xact_lock(hashtextextended('artifact-practice-bindings',0));
  perform from public.profiles where id=p_actor and role in ('teacher','admin') for share;
  if not found then raise insufficient_privilege; end if;
  select * into ref from jsonb_populate_record(null::public.course_action_bindings,p_binding);
  perform from public.courses c where c.id=ref.course_id and c.lifecycle='published' and not c.class_scoped
    and ((c.course_type='standard' and c.author_user_id=p_actor) or
         (c.course_type='personal' and c.owner_user_id=p_actor)) for update;
  if not found then raise insufficient_privilege; end if;
  select type into action_type from public.knowledge_edge_actions where id=ref.action_id and status='active' for share;
  if not found then raise no_data_found; end if;
  if (ref.micro_path_id is not null and (action_type<>'micro_learning' or ref.assignment_id is not null))
    or (ref.assignment_id is not null and action_type<>'practice_task') then
    raise check_violation using message='executor_type_mismatch';
  end if;
  select * into saved from public.course_action_bindings b
    where b.course_id=ref.course_id and b.action_id=ref.action_id for update;
  if found then
    if not p_binding?'micro_path_id' then ref.micro_path_id:=saved.micro_path_id; end if;
    if not p_binding?'assignment_id' then ref.assignment_id:=saved.assignment_id; end if;
    -- A repeat save has no new execution version. Do not disturb a running
    -- learner's binding timestamp or a historical disabled reference.
    if row(saved.context,saved.contact,saved.instructions,saved.resources,saved.available,saved.micro_path_id,saved.assignment_id)
      is not distinct from row(ref.context,ref.contact,ref.instructions,ref.resources,ref.available,ref.micro_path_id,ref.assignment_id)
      then
        if saved.available then perform private.check_practice_executors(ref.course_id,ref.action_id); end if;
        return saved;
    end if;
  end if;

  insert into public.course_action_bindings
    (course_id,action_id,context,contact,instructions,resources,available,micro_path_id,assignment_id)
  values (ref.course_id,ref.action_id,ref.context,ref.contact,ref.instructions,ref.resources,
    ref.available,ref.micro_path_id,ref.assignment_id)
  on conflict(course_id,action_id) do update set
    context=excluded.context,contact=excluded.contact,instructions=excluded.instructions,
    resources=excluded.resources,available=excluded.available,updated_at=clock_timestamp(),
    micro_path_id=excluded.micro_path_id,assignment_id=excluded.assignment_id
  returning * into saved;
  return saved;
end $$;
revoke all on function public.save_owned_action_binding(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_owned_action_binding(uuid,jsonb) to service_role;

-- Preserve the established commands, ACLs, evidence/route/slot lock order
-- and idempotency. Lock configuration then course *before* those locks, also
-- in the older callable entry points. Re-read rows after waiting for a writer.
do $$
declare
  patch record;
  body text;
  next_body text;
  anchor text;
  gate constant text := '  perform pg_advisory_xact_lock_shared(hashtextextended(''artifact-practice-bindings'',0));';
begin
  for patch in select * from (values
    ('public.select_route_action_v3','p_course_id'),
    ('public.select_edge_action_v2','p_course_id'),
    ('public.select_edge_action','p_course_id'),
    ('public.transition_route_action_v3','r.course_id'),
    ('public.transition_edge_action_run_v2','r.course_id'),
    ('public.transition_edge_action_run','r.course_id'),
    ('private.write_practice_attempt','course_ref'),
    ('public.withdraw_learning_attempt','scope_run.course_id'),
    ('private.lock_owned_course_draft',null),
    ('public.publish_persisted_edition',null)
  ) locks(name,scope)
  loop
    select pg_get_functiondef(p.oid) into strict body
      from pg_proc p where p.pronamespace=split_part(patch.name,'.',1)::regnamespace
        and p.proname=split_part(patch.name,'.',2);
    anchor:=case patch.name
      when 'private.write_practice_attempt' then '    task_ref:=original.assignment_id;'
      when 'public.withdraw_learning_attempt' then '      perform pg_advisory_xact_lock(hashtextextended(''criterion-evidence:''||p_user_id::text,0));'
      else E'\nbegin\n' end;
    next_body:=case
      when patch.name='private.write_practice_attempt' then replace(body,anchor,anchor||E'\n  '||gate||
        E'\n    perform from public.courses where id=course_ref for share;')
      when patch.name='public.withdraw_learning_attempt' then replace(body,anchor,'    '||gate||
        E'\n      perform from public.courses where id=scope_run.course_id for share;\n'||anchor)
      else replace(body,anchor,anchor||gate||E'\n'||case
        when patch.scope is null then ''
        when patch.scope='r.course_id' then
          E'  perform from public.courses c join public.edge_action_runs execution on execution.course_id=c.id\n    where execution.id=p_run_id and execution.user_id=p_user_id for share of c;\n'
        else E'  perform from public.courses where id=p_course_id for share;\n' end)
      end;
    if next_body=body then raise exception 'Missing action lock point in %',patch.name; end if;
    execute next_body;
  end loop;
end $$;

-- The original creation marker already expires on publication, deletion
-- and ownership changes. Personal drafts can be generation inputs too,
-- never credentials for standard-course publication. Do not backfill.
do $$
declare
  body text:=pg_get_functiondef('private.capture_catalog_origin()'::regprocedure);
  source constant text:=$old$new.source_course_id is null and not new.class_scoped and new.course_type='standard'$old$;
begin
  if strpos(body,source)=0 or strpos(body,'old.author_user_id,old.course_type')=0
    or strpos(body,'new.author_user_id,new.course_type')=0 then
    raise exception 'Unexpected course origin projection';
  end if;
  body:=replace(body,source,$new$not new.class_scoped and (
        (new.course_type='standard' and new.source_course_id is null)
        or (new.course_type='personal' and new.owner_user_id is not null))$new$);
  body:=replace(body,'old.author_user_id,old.course_type','old.author_user_id,old.owner_user_id,old.course_type');
  execute replace(body,'new.author_user_id,new.course_type','new.author_user_id,new.owner_user_id,new.course_type');
end $$;
drop trigger capture_catalog_origin on public.courses;
create trigger capture_catalog_origin after insert or delete or update of id,source_course_id,lifecycle,
  author_user_id,owner_user_id,course_type,class_scoped on public.courses
  for each row execute function private.capture_catalog_origin();

-- A run records server-validated input before generation. Null means an
-- older run for which this information was not collected, never a request
-- to infer a goal or parsing attempt from today's course.
alter table public.course_mapping_runs
  add column generation_run_id uuid,
  add column target_outcome text;
alter table public.knowledge_generation_runs
  add column input_revision text,
  add column parsing_job_id uuid,
  add column parsing_attempt integer;

-- Older service clients used two independent UPDATEs before calling the
-- model. Reject those writes even during rollout. Creation/import (INSERT),
-- lifecycle changes and the existing owner-checked definer commands remain
-- unchanged. Row locking still uses the original table grants.
create function private.guard_generation_update() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if current_user='service_role' and
    (new.target_outcome is distinct from old.target_outcome or new.generation_status='parsed') then
    raise insufficient_privilege;
  end if;
  return new;
end $$;
revoke all on function private.guard_generation_update() from public,anon,authenticated,service_role;
create trigger course_generation_update before update of target_outcome,generation_status on public.courses
  for each row execute function private.guard_generation_update();

-- One decision before handing data to a model and again, under the same
-- locks, inside each final write transaction. Only the server can create a
-- run. A run ID never substitutes for current ownership and capability.
create function public.check_course_generation_input(p_phase text,p_run_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  mapping public.course_mapping_runs;
  generation public.knowledge_generation_runs;
  course public.courses;
  actor uuid;
  scope text;
  base text;
begin
  if p_phase='mapping' then
    select * into mapping from public.course_mapping_runs where id=p_run_id and status='running' for update;
    actor:=mapping.owner_user_id;
    scope:=mapping.course_id;
    base:=mapping.input_revision;
  elsif p_phase='knowledge' then
    select * into generation from public.knowledge_generation_runs where id=p_run_id and status='running' for update;
    actor:=generation.owner_user_id;
    scope:=generation.course_id;
    base:=generation.input_revision;
  else
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('artifact-practice-bindings',0));
  perform from public.profiles where id=actor and 'global-domain-admin'=any(capabilities) for share;
  if not found then raise insufficient_privilege; end if;
  select * into course from public.courses c where c.id=scope and not c.class_scoped
    and ((c.course_type='standard' and c.author_user_id=actor)
      or (c.course_type='personal' and c.owner_user_id=actor)) for update;
  if not found then raise insufficient_privilege; end if;
  -- catalog_initial also excludes saved drafts. Identify this specific
  -- conflict first, after verifying the caller, without claiming a release.
  if course.lifecycle='draft' and exists(select from public.course_authoring_drafts where course_id=scope)
    then raise check_violation using message='course_generation_draft_exists'; end if;
  -- Returning a published course to draft does not make it a fresh input.
  -- This branch already requires a named owner, so catalog_initial never
  -- has to authorize an imported, unclaimed course from a content stamp.
  if course.lifecycle<>'draft'
    or (course.course_type='standard' and not private.catalog_initial(scope,null))
    or (course.course_type='personal' and not exists(select from private.catalog_origins
      where course_id=scope and creation_xid is not null and import_stamp is null))
    or exists(select from private.platform_editions where course_id=scope)
    or exists(select from public.class_course_editions where course_id=scope)
    or exists(select from public.class_task_releases where course_id=scope)
    or exists(select from public.learning_attempts where course_id=scope)
    or exists(select from public.user_assignment_states where course_id=scope)
    or exists(select from public.user_course_states where course_id=scope)
    then raise check_violation using message='practice_mapping_published'; end if;
  if base is null or course.revision is distinct from base
    or not exists(select from public.course_curricula where course_id=scope) then
    raise serialization_failure using message='course_generation_input_changed';
  end if;
  if p_phase='mapping' then
    select * into generation from public.knowledge_generation_runs
      where course_id=scope and status='completed' order by created_at desc,id desc limit 1 for share;
    if generation.owner_user_id is distinct from actor then raise insufficient_privilege; end if;
    if mapping.generation_run_id is distinct from generation.id
      or course.generation_status not in ('curriculum-generated','ready') then
      raise serialization_failure using message='course_generation_input_changed';
    end if;
    if nullif(btrim(mapping.target_outcome),'') is null then
      raise invalid_parameter_value using message='course_target_outcome_required';
    end if;
  else
    -- Replacing the curriculum would also cascade its historical outcomes.
    if exists(select from public.course_assignments where course_id=scope)
      or exists(select from public.chapter_outcomes where course_id=scope)
      then raise check_violation using message='course_generation_curriculum_in_use'; end if;
    perform from public.material_parsing_jobs j join public.materials m
      on m.course_id=j.course_id and m.id=j.material_id and m.storage_path=j.source_storage_path
      where j.id=generation.parsing_job_id and j.attempt=generation.parsing_attempt
        and j.status='completed' and j.normalized_artifact_path is not null
        and j.course_id=scope and j.material_id=generation.material_id for share of j,m;
    if not found or (select count(*) from public.materials where course_id=scope)<>1 then
      raise serialization_failure using message='course_generation_input_changed';
    end if;
  end if;
end $$;
revoke all on function public.check_course_generation_input(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.check_course_generation_input(text,uuid) to service_role;

do $$
declare
  body text:=pg_get_functiondef('public.persist_knowledge_generation(uuid,jsonb)'::regprocedure);
  opening constant text:='  select * into source_material';
begin
  if strpos(body,opening)=0 then raise exception 'Unexpected knowledge generation function'; end if;
  execute replace(body,opening,
    E'  perform public.check_course_generation_input(''knowledge'',target_run_id);\n'||opening);
end $$;

-- Both checks run before returning to the caller, including rollback-based
-- previews and public-copy previews. Deferred work must not escape to COMMIT.
do $$
declare
  cmd regprocedure;
  body text;
  opening text;
  scope text;
  closing text;
  guards constant text:='public.artifact_practice_action_guard,public.artifact_practice_assignment_guard,'||
    'public.artifact_practice_binding_guard,public.node_executor_coverage_guard,public.node_executor_path_guard';
begin
  foreach cmd in array array['public.publish_course_authoring_draft_base(text,integer)'::regprocedure,
    'public.persist_course_mapping(uuid,jsonb)'::regprocedure]
  loop
    body:=pg_get_functiondef(cmd);
    if cmd='public.persist_course_mapping(uuid,jsonb)'::regprocedure then
      scope:='mapping_run.course_id';
      opening:='  delete from public.material_knowledge_coverages where course_id = mapping_run.course_id;';
      closing:='  update public.courses set generation_status = ''ready'', updated_at = now() where id = mapping_run.course_id;';
      if strpos(body,closing)=0 then raise exception 'Unexpected course mapping update'; end if;
      -- The model never supplies the course goal. Advancing revision makes
      -- a second run prepared from the same draft conflict under the lock.
      body:=replace(body,closing,$finish$
  update public.courses set generation_status='ready',target_outcome=mapping_run.target_outcome,
    revision=target_run_id::text,updated_at=now() where id=mapping_run.course_id;$finish$);
      closing:='  update public.courses set generation_status=''ready'',target_outcome=mapping_run.target_outcome,';
      body:=replace(body,'  if (select generation_status from public.courses where id = mapping_run.course_id)', $lock$
  perform public.check_course_generation_input('mapping',target_run_id);
  if (select generation_status from public.courses where id = mapping_run.course_id)$lock$);
      if strpos(body,'public.check_course_generation_input')=0 then raise exception 'Missing course mapping lock'; end if;
    else
      scope:='p_course_id';
      -- Rollback-only resource previews stop at this projection. Include
      -- authored references here too, before checking final executability.
      body:=replace(body,'experience,inherited_outputs,dependency_rationale)',
        'experience,inherited_outputs,dependency_rationale,output_contract)');
      body:=replace(body,$old$nullif(item->>'dependencyRationale',''))$old$,
        $new$nullif(item->>'dependencyRationale',''),
          case when d.payload->'platformPointVersion'='1'::jsonb then item->'outputContract' end)$new$);
      body:=replace(body,'dependency_rationale=excluded.dependency_rationale;',
        $new$dependency_rationale=excluded.dependency_rationale,
        output_contract=case when d.payload->'platformPointVersion'='1'::jsonb
          then excluded.output_contract else course_assignments.output_contract end;$new$);
      if strpos(body,'dependency_rationale,output_contract)')=0 or strpos(body,'item->''outputContract'' end)')=0
         or strpos(body,'else course_assignments.output_contract end;')=0
        then raise exception 'Unexpected practice reference projection'; end if;
      opening:='  delete from final_project_outcome_compositions where course_id = p_course_id;';
      closing:='  next_revision := ''published-'' || gen_random_uuid()::text;';
    end if;
    if strpos(body,opening)=0 or strpos(body,closing)=0 then raise exception 'Unexpected assignment projection %',cmd; end if;
    body:=replace(body,opening,'  declare prior_gates jsonb:=private.unpinned_practice_requirements('||scope||E');\n  begin\n'||
      '  set constraints '||guards||E' deferred;\n'||opening);
    body:=replace(body,closing,'  set constraints '||guards||E' immediate;\n'||
      '  perform private.verify_unpinned_practice('||scope||E',prior_gates);\n  end;\n'||closing);
    execute body;
  end loop;
end $$;

-- Withdraw the exact original completion even after retirement. Try the
-- same retained-run checks used by start and submit inside a subtransaction.
-- A business rejection rolls back only the attempted resume, never the receipt
-- withdrawal. An unexpected DB failure still aborts the whole transaction.
do $$
declare
  body text:=pg_get_functiondef('public.withdraw_learning_attempt(uuid,uuid,text)'::regprocedure);
  prior text:=$old$      update public.edge_action_runs r set
        status=case when occupied then 'cancelled' else 'in_progress' end,
        assignment_attempt_id=null, completed_at=null, updated_at=now_at
      where r.id=scope_run.id;
      recovery:=case when occupied then 'slot_in_use' else 'resumed' end;
      restored_status:=case when not occupied then 'started' end;$old$;
begin
  if strpos(body,prior)=0 then raise exception 'Unexpected Action recovery'; end if;
  execute replace(body,prior,$new$      recovery:=case when occupied then 'slot_in_use' else 'executor_unavailable' end;
      if not occupied and exists(
        select from public.courses c
        join public.knowledge_edge_actions a on a.id=scope_run.action_id and a.type='practice_task' and a.status='active'
        join public.course_action_bindings b on b.id=scope_run.binding_id and b.action_id=a.id
          and b.course_id=c.id and b.assignment_id=scope_run.assignment_id and b.available and b.micro_path_id is null
        where c.id=scope_run.course_id and c.lifecycle='published' and not c.class_scoped
          and (case when c.course_type='personal' then c.owner_user_id=p_user_id
            when c.course_type='standard' then exists(
              select from private.platform_attempt_terms t
              where t.attempt_id=attempt_record.id and t.terms is not null
                and t.course_revision=coalesce((select en.revision from private.platform_enrollments en
                  where en.course_id=c.id and en.student_id=p_user_id),c.revision)
                and t.terms=private.student_practice_terms(p_user_id,c.id,scope_run.assignment_id))
            else false end)
          and a.updated_at=(scope_run.execution_snapshot#>>'{action,updated_at}')::timestamptz
          and b.updated_at=(scope_run.execution_snapshot#>>'{binding,updated_at}')::timestamptz
          and exists(select from public.practice_tasks(p_user_id,c.id) t where t.id=b.assignment_id)
      ) then
        begin
          update public.edge_action_runs r set status='in_progress',
            assignment_attempt_id=null, completed_at=null, updated_at=now_at where r.id=scope_run.id;
          perform public.require_action_execution_conditions(p_user_id,scope_run.course_id,
            scope_run.action_id,scope_run.binding_id,scope_run.id);
          recovery:='resumed';
        exception when check_violation or no_data_found or sqlstate 'PT409' then
          recovery:='executor_unavailable';
        end;
      end if;
      if recovery<>'resumed' then
        update public.edge_action_runs r set status='cancelled',
          assignment_attempt_id=null, completed_at=null, updated_at=now_at where r.id=scope_run.id;
      end if;
      restored_status:=case when recovery='resumed' then 'started' end;$new$);
end $$;

notify pgrst,'reload schema';
