-- An author can keep a task without arranging it for this edition. Pending
-- work belongs to the same immutable edition, never to learner content or
-- to a new active draft. A claimed placement must survive validation.
alter table private.platform_editions add column unassigned_practice jsonb;

-- A legacy editor cannot round-trip the preview format. Recheck the saved
-- marker while holding the original course and draft locks. Earlier releases
-- may have no live draft: don't discard an author's held tasks on first save.
create function private.pending_practice(rt jsonb) returns text[]
language sql immutable set search_path='' as $$
  select array_agg(t->>'id') from jsonb_array_elements(rt->'assignments') t
    where not t ? 'pointPlacement'
      and not exists(select from jsonb_array_elements(rt->'assignmentCoverages') c
        where c->>'assignmentId'=t->>'id')
$$;
revoke all on function private.pending_practice from public,anon,authenticated,service_role;

do $$
declare
  saving text:=pg_get_functiondef('public.save_course_draft(uuid,text,integer,jsonb)'::regprocedure);
  publishing text:=pg_get_functiondef('public.publish_owned_course_draft(text,integer,uuid)'::regprocedure);
  save_hook text:='next_payload:=p_change;';
  publish_hook text:='perform private.lock_owned_course_draft(p_actor,p_course_id,p_expected_revision);';
begin
  if array_length(string_to_array(saving,save_hook),1)<>2
    or array_length(string_to_array(publishing,publish_hook),1)<>2 then raise exception 'Unexpected draft command'; end if;
  execute replace(saving,save_hook,$save$
    if not c.class_scoped and c.course_type='standard' then
      declare
        held text[];
      begin
        if d.payload->'platformPointVersion'='1'::jsonb then
          if p_change->'platformPointVersion' is distinct from '1'::jsonb
            then raise sqlstate 'PT409' using message='preview_draft'; end if;
          held:=private.pending_practice(d.payload->'previewRuntime');
        elsif d.course_id is null then
          select private.pending_practice(e.unassigned_practice) into held from private.platform_editions e
            where (e.course_id,e.revision)=(c.id,c.revision) and c.author_user_id=p_actor
              and e.content#>>'{courses,author_user_id}'=p_actor::text;
          if held is not null and p_change->'platformPointVersion' is distinct from '1'::jsonb
            then raise sqlstate 'PT409' using message='preview_draft'; end if;
        end if;
        if exists(select from unnest(held) old(id)
          where not exists(select from jsonb_array_elements(p_change#>'{previewRuntime,assignments}') a
            where a->>'id'=old.id))
          then raise sqlstate 'PT409' using message='practice_source_changed'; end if;
      end;
    end if;
    next_payload:=p_change;$save$);
  execute replace(publishing,publish_hook,publish_hook||$publish$
  if exists(select from public.course_authoring_drafts d where d.course_id=p_course_id
      and d.payload->'platformPointVersion'='1'::jsonb)
    then raise sqlstate 'PT409' using message='preview_draft'; end if;$publish$);
end $$;

-- Called only with the original locked server draft. Both rollback preview
-- and publication project the same tasks and retain all their coverage rows.
create function private.issue_practice(p_payload jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  rt jsonb:=p_payload->'previewRuntime';
  pending text[];
  issued jsonb;
  held jsonb;
begin
  if p_payload->'platformPointVersion' is distinct from '1'::jsonb then return jsonb_build_object('runtime',rt); end if;
  pending:=private.pending_practice(rt);
  if pending is null then return jsonb_build_object('runtime',rt); end if;
  if array_position(pending,null) is not null or
    exists(select from jsonb_array_elements(rt->'assignments') t group by t->>'id' having count(*)>1)
    or exists(select from jsonb_array_elements(p_payload#>'{state,assignments}') t
      where t->>'id'=any(pending) and t ? 'pointPlacement')
    or exists(select from jsonb_array_elements(p_payload#>'{state,assignmentCoverages}') c
      where c->>'assignmentId'=any(pending))
    or exists(select from jsonb_array_elements(rt->'assignmentDependencies') e
      where e->>'sourceAssignmentId'=any(pending) and e->>'targetAssignmentId'<>all(pending)
        and e->>'strength'='hard')
    then raise invalid_parameter_value; end if;
  with parts as (
    select 'assignments' as kind,t as item,n,t->>'id'=any(pending) as pending
      from jsonb_array_elements(rt->'assignments') with ordinality a(t,n)
    union all
    select 'assignmentDependencies',e,n,
      e->>'sourceAssignmentId'=any(pending) or e->>'targetAssignmentId'=any(pending)
      from jsonb_array_elements(rt->'assignmentDependencies') with ordinality d(e,n)
    union all
    select 'assignmentOutcomeCompositions',c,n,c->>'assignmentId'=any(pending)
      from jsonb_array_elements(rt->'assignmentOutcomeCompositions') with ordinality o(c,n)
  ), grouped as (
    select kind,coalesce(jsonb_agg(item order by n) filter(where not parts.pending),'[]') as active,
      coalesce(jsonb_agg(item order by n) filter(where parts.pending),'[]') as inactive
      from parts group by kind
  )
  select rt||jsonb_object_agg(kind,active),jsonb_object_agg(kind,inactive) into issued,held from grouped;
  return jsonb_build_object('runtime',issued,'pending',held);
end $$;
revoke all on function private.issue_practice from public,anon,authenticated,service_role;

-- Scope, role, revision, lock order, identity and count checks in both
-- commands remain in place. Operate on the projected value, never modify
-- the draft to run a preflight, including when Public Copy remaps points.
do $$
declare
  base text:=pg_get_functiondef('public.publish_course_authoring_draft_base(text,integer)'::regprocedure);
  projection text:=pg_get_functiondef('public.publish_task_projection(text,integer,uuid,jsonb)'::regprocedure);
  start_base text:='runtime := d.payload -> ''previewRuntime'';';
  start_projection text:='select d.payload->''previewRuntime'',d.payload#>''{state,assignments}'' into strict saved,overrides';
begin
  if array_length(string_to_array(base,start_base),1)<>2
    or array_length(string_to_array(projection,start_projection),1)<>2 then raise exception 'Unexpected practice projection'; end if;
  execute replace(base,start_base,$replace$runtime := private.issue_practice(d.payload)->'runtime';$replace$);
  execute replace(projection,start_projection,
    $replace$select private.issue_practice(d.payload)->'runtime',d.payload#>'{state,assignments}' into strict saved,overrides$replace$);
end $$;

-- Extend the only frozen-edition insert. Keep the older signatures for
-- registering previous editions and their pre-existing Micro evidence.
do $$
declare
  freezer text:=pg_get_functiondef('private.freeze_platform_edition(text,jsonb,jsonb,uuid)'::regprocedure);
  publisher text:=pg_get_functiondef('private.publish_platform_tasks(text,integer,uuid,jsonb,jsonb,jsonb)'::regprocedure);
  catalog text:=pg_get_functiondef('public.publish_persisted_edition(text,uuid,text,jsonb,jsonb)'::regprocedure);
  put text:='review_tasks,micro_basis,micro_intake)';
  vals text:='previous->''basis'',previous->''intake'');';
  call_publish text:='perform private.freeze_platform_edition(c.id,p_map,p_review_tasks);';
  call_catalog text:='perform private.freeze_platform_edition(p_course,p_map,p_tasks);';
begin
  if array_length(string_to_array(freezer,put),1)<>2
    or array_length(string_to_array(freezer,vals),1)<>2
    or array_length(string_to_array(freezer,'p_tasks jsonb, p_actor uuid)'),1)<>2
    or array_length(string_to_array(publisher,call_publish),1)<>2
    or array_length(string_to_array(catalog,call_catalog),1)<>2 then raise exception 'Unexpected practice freezer'; end if;
  freezer:=replace(freezer,'p_tasks jsonb, p_actor uuid)','p_tasks jsonb, p_actor uuid, p_pending jsonb)');
  freezer:=replace(freezer,put,'review_tasks,micro_basis,micro_intake,unassigned_practice)');
  execute replace(freezer,vals,$replace$previous->'basis',previous->'intake',p_pending);
  if p_pending is not null and (p_actor is null or current_course.author_user_id is distinct from p_actor)
    then raise insufficient_privilege; end if;$replace$);
  execute replace(publisher,call_publish,$replace$perform private.freeze_platform_edition(c.id,p_map,p_review_tasks,p_actor,
      private.issue_practice(payload)->'pending');$replace$);
  execute replace(catalog,call_catalog,$replace$perform private.freeze_platform_edition(p_course,p_map,p_tasks,p_actor,(
    select e.unassigned_practice from private.platform_editions e
      where (e.course_id,e.revision)=(p_course,source#>>'{content,courses,revision}')
        and e.content#>>'{courses,author_user_id}'=p_actor::text
        and source#>>'{content,courses,author_user_id}'=p_actor::text));$replace$);
end $$;
revoke all on function private.freeze_platform_edition(text,jsonb,jsonb,uuid,jsonb) from public,anon,authenticated,service_role;
create or replace function private.freeze_platform_edition(p_course text,p_map jsonb,p_tasks jsonb,p_actor uuid)
returns void language sql security definer set search_path='' as $$
  select private.freeze_platform_edition(p_course,p_map,p_tasks,p_actor,null);
$$;

-- Only the authenticated original editor can restore the matching current
-- edition. Do not return review_tasks: they contain full working documents.
-- Reveal expected values only for a unique, unchanged task and case.
create function public.course_practice_source(p_actor uuid,p_course text,p_revision text)
returns table(course_id text,revision text,unassigned jsonb,answers jsonb)
language sql stable security definer set search_path='' as $$
  with frozen as materialized (
    select e.course_id,e.revision,e.unassigned_practice,e.review_tasks,e.content
    from public.course_authoring_scope(p_actor,p_course) c join private.platform_editions e
      on (c.course_id,c.revision)=(e.course_id,e.revision)
    where c.author_user_id=p_actor and c.course_type='standard' and not c.class_scoped
      and c.lifecycle in ('published','draft') and c.revision=p_revision and c.draft_revision=0
      and e.content#>>'{courses,id}'=p_course and e.content#>>'{courses,revision}'=p_revision
      and e.content#>>'{courses,author_user_id}'=p_actor::text
  ), reviews as (
    select t as item,count(*) over(partition by t->>'id') as copies
      from frozen f,jsonb_array_elements(case when jsonb_typeof(f.review_tasks)='array' then f.review_tasks end) t
  ), tasks as (
    select a as item,count(*) over(partition by a->>'id') as copies
      from frozen f,jsonb_array_elements(case when jsonb_typeof(f.content->'course_assignments')='array'
        then f.content->'course_assignments' end) a
  ), matched as (
    select t.item as teacher,a.item as learner from reviews t join tasks a
      on t.item->>'id'=a.item->>'id' and t.item->>'title'=a.item->>'title'
        and t.item->>'workflowTemplateId'=a.item->>'workflow_template_id'
    where t.copies=1 and a.copies=1 and a.item->>'course_id'=p_course and t.item->>'courseId'=p_course
      and a.item->>'mode'='workflow' and jsonb_typeof(t.item->'cases')='array'
      and jsonb_typeof(a.item#>'{practice_settings,cases}')='array'
  ), samples as (
    select m.teacher->>'id' as task,m.teacher->>'workflowTemplateId' as template,c as original,
      count(*) over(partition by m.teacher->>'id',c->>'id') as copies
    from matched m,jsonb_array_elements(m.teacher->'cases') c
  ), visible as (
    select m.learner->>'id' as task,c as actual,count(*) over(partition by m.learner->>'id',c->>'id') as copies
    from matched m,jsonb_array_elements(m.learner#>'{practice_settings,cases}') c
  )
  select f.course_id,f.revision,f.unassigned_practice,coalesce((
    select jsonb_agg(jsonb_build_object('task',s.task,'template',s.template,'sample',s.original->'id',
      'input',s.original->'input','expected',s.original->'expected') order by s.task,s.original->>'id')
    from samples s join visible v on s.task=v.task and s.original->>'id'=v.actual->>'id'
    where s.copies=1 and v.copies=1 and s.original ? 'expected' and s.original ? 'input'
      and s.original-'expected'=v.actual
  ),'[]'::jsonb) from frozen f
$$;
revoke all on function public.course_practice_source from public,anon,authenticated;
grant execute on function public.course_practice_source to service_role;

notify pgrst,'reload schema';
