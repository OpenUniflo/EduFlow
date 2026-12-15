-- Saved revisions and published template graphs use independent Workflow
-- references. Existing revisions remain immutable and readable.
create function workflow_private.assert_independent_subflows(p_definition jsonb)
returns void language plpgsql immutable set search_path='' as $$
declare
  node jsonb;
begin
  node := jsonb_path_query_first(p_definition, '$.nodes[*] ? (@.type == "core.subgraph" && exists(@.config.graph))');
  if node is not null then
    raise exception 'EMBEDDED_SUBGRAPH_UNSUPPORTED: %', node->>'id';
  end if;
end $$;

create function workflow_private.independent_subflows_on_write()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  target jsonb;
begin
  perform workflow_private.assert_independent_subflows(new.definition);
  if TG_TABLE_NAME = 'workflow_revisions' and jsonb_path_exists(
    new.definition, '$.nodes[*] ? (@.type == "core.subgraph" && exists(@.config.workflowRef))'
  ) then
    for target in select jsonb_array_elements(workflow_private.workflow_reference_resolve(new.owner_user_id,new.definition)->'targets') loop
      perform workflow_private.assert_independent_subflows(target->'definition');
    end loop;
  end if;
  return new;
end $$;

create trigger workflow_revision_independent_subflows
  before insert or update of definition on public.workflow_revisions
  for each row execute function workflow_private.independent_subflows_on_write();
create trigger workflow_template_independent_subflows
  before insert or update of definition on public.workflow_templates
  for each row execute function workflow_private.independent_subflows_on_write();
create trigger workflow_template_component_independent_subflows
  before insert or update of definition on public.workflow_template_components
  for each row execute function workflow_private.independent_subflows_on_write();

create function workflow_private.assert_template_manifest(p_template text)
returns void language plpgsql security definer set search_path='' as $$
declare
  template public.workflow_templates;
  manifest jsonb;
  item jsonb;
  ref jsonb;
  queue jsonb;
  components jsonb;
  visited jsonb := '[]'::jsonb;
  target jsonb;
  target_key jsonb;
  next_path jsonb;
  depth int;
  walked int := 0;
begin
  select * into template from public.workflow_templates where id=p_template for no key update;
  if not found or template.definition->>'schemaVersion' is distinct from '2.0' then return; end if;
  manifest := template.dependency_manifest;
  if manifest is null then
    if jsonb_path_exists(template.definition,'$.nodes[*] ? (@.type == "core.subgraph")') then
      raise exception 'INVALID_TEMPLATE_PACKAGE: fixed template references require a manifest';
    end if;
    return;
  end if;
  components := manifest->'components';
  if manifest->'version' is distinct from '1'::jsonb or jsonb_typeof(components) is distinct from 'array'
    or jsonb_array_length(components) not between 1 and 32 then
    raise exception 'INVALID_TEMPLATE_PACKAGE: invalid dependency manifest';
  end if;
  queue := jsonb_build_array(jsonb_build_object('definition',template.definition,'path','[]'::jsonb));
  while jsonb_array_length(queue)>0 loop
    item := queue->0;
    queue := queue-0;
    depth := jsonb_array_length(item->'path');
    for ref in select jsonb_path_query(item->'definition','$.nodes[*] ? (@.type == "core.subgraph")') loop
      target_key := jsonb_build_object('id',ref->'config'->'workflowRef'->'workflowId',
                                      'revision',ref->'config'->'workflowRef'->'revision');
      walked := walked + 1;
      if walked>256 or depth>=8 or item->'path' @> jsonb_build_array(target_key) then
        raise exception 'INVALID_TEMPLATE_PACKAGE: cyclic or excessive dependency at %', ref->>'id';
      end if;
      if not components @> jsonb_build_array(target_key) then
        raise exception 'INVALID_TEMPLATE_PACKAGE: missing declared dependency at %', ref->>'id';
      end if;
      select c.definition into target from public.workflow_template_components c
        where template_id=p_template and component_id=target_key->>'id'
          and to_jsonb(c.revision)=target_key->'revision';
      if not found then raise exception 'INVALID_TEMPLATE_PACKAGE: missing stored dependency at %', ref->>'id'; end if;
      perform workflow_private.assert_independent_subflows(target);
      perform workflow_private.workflow_reference_mapping_check(target,ref->'inputs',ref->'writes');
      if not visited @> jsonb_build_array(target_key) then
        visited := visited || jsonb_build_array(target_key);
      end if;
      next_path := (item->'path') || jsonb_build_array(target_key);
      queue := queue || jsonb_build_array(jsonb_build_object('definition',target,'path',next_path));
    end loop;
  end loop;
  if jsonb_array_length(visited)<>jsonb_array_length(components) then
    raise exception 'INVALID_TEMPLATE_PACKAGE: unreachable or duplicate dependencies';
  end if;
end $$;

create function workflow_private.template_manifest_on_write()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if TG_TABLE_NAME = 'workflow_templates' then
    perform workflow_private.assert_template_manifest(new.id);
  else
    if TG_OP = 'UPDATE' and old is distinct from new then
      raise exception 'INVALID_TEMPLATE_PACKAGE: dependency revisions are immutable';
    end if;
    if TG_OP = 'DELETE' then
      perform workflow_private.assert_template_manifest(old.template_id);
    else
      perform workflow_private.assert_template_manifest(new.template_id);
    end if;
  end if;
  return null;
end $$;

create constraint trigger workflow_template_manifest_valid
  after insert or update on public.workflow_templates
  deferrable initially deferred for each row execute function workflow_private.template_manifest_on_write();
create constraint trigger workflow_template_component_manifest_valid
  after insert or update or delete on public.workflow_template_components
  deferrable initially deferred for each row execute function workflow_private.template_manifest_on_write();
