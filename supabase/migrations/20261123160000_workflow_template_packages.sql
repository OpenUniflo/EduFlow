-- The definitions of reusable template dependencies are persisted separately.
alter table public.workflow_templates
  add column dependency_manifest jsonb,
  add column editor_document jsonb;

create table public.workflow_template_components (
  template_id text not null references public.workflow_templates(id) on delete cascade,
  component_id text not null,
  revision integer not null check (revision > 0),
  definition jsonb not null,
  editor_document jsonb not null,
  primary key (template_id, component_id, revision)
);

alter table public.workflow_template_components enable row level security;
revoke all on table public.workflow_template_components from public, anon, authenticated;
grant select, insert, update, delete on table public.workflow_template_components to service_role;

create function public.workflow_v2_create_template_package(
  p_owner uuid,
  p_template text,
  p_manifest jsonb,
  p_template_updated_at timestamptz,
  p_workflow text,
  p_reuse boolean,
  p_request_hash text,
  p_environment text,
  p_works jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  template public.workflow_templates;
  head public.workflow_v2_definitions;
  work jsonb;
  receipt jsonb;
  work_id text;
  component jsonb;
  current_component public.workflow_template_components;
begin
  if jsonb_typeof(p_works) is distinct from 'array'
    or jsonb_array_length(p_works) not between 2 and 33
    or p_works->-1->'definition'->>'workflowId' is distinct from p_workflow then
    raise exception 'INVALID_TEMPLATE_PACKAGE';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('workflow:template:'||p_owner||':'||p_workflow,0));
  select * into head from public.workflow_v2_definitions
    where owner_user_id=p_owner and workflow_id=p_workflow;
  if found then
    if head.archived then raise exception 'WORKFLOW_ARCHIVED'; end if;
    if not p_reuse and head.provenance->>'creationHash' is distinct from p_request_hash then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return jsonb_build_object('workflowId',p_workflow,'revision',head.current_revision,'editorRevision',head.editor_revision);
  end if;

  select * into template from public.workflow_templates where id=p_template for share;
  if not found or template.updated_at is distinct from p_template_updated_at
    or template.dependency_manifest is distinct from p_manifest then
    raise exception 'SOURCE_CHANGED';
  end if;

  for work in select value from jsonb_array_elements(p_works) loop
    work_id := work->'definition'->>'workflowId';
    component := work->'source';
    if work_id <> p_workflow then
      select * into current_component from public.workflow_template_components
        where template_id=p_template and component_id=component->>'id'
          and revision=(component->>'revision')::integer for share;
      if not found or current_component.definition is distinct from component->'definition'
        or current_component.editor_document is distinct from component->'editor' then
        raise exception 'SOURCE_CHANGED';
      end if;
    end if;
    receipt := public.workflow_v2_save(
      p_owner,work_id,null,null,work->'definition',work->'editor',work->>'hash',
      case when work_id=p_workflow then
        jsonb_build_object('sourceTemplateId',p_template,'sourceTemplatePurpose',template.purpose,
          'creationHash',p_request_hash,'libraryGroup','general')
      else jsonb_build_object('sourceTemplateId',p_template,'sourceTemplateComponent',component->>'id',
          'sourceTemplateComponentRevision',component->'revision','libraryGroup','general') end,
      p_environment);
  end loop;
  return receipt;
end $$;

revoke all on function public.workflow_v2_create_template_package(uuid,text,jsonb,timestamptz,text,boolean,text,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.workflow_v2_create_template_package(uuid,text,jsonb,timestamptz,text,boolean,text,text,jsonb)
  to service_role;
