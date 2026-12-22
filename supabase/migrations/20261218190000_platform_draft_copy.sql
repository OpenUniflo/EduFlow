-- Confirm forks when the author saves, before the source can advance.
-- Only explicitly replaced positions on a platform course are private.
-- Class draft and platform fork revisions share the same graph writer.
create or replace function private.save_class_draft_points() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  platform_copy boolean:=new.payload->>'classPointVersion' is distinct from '1';
  item jsonb;
  point text;
  body text;
  prior public.knowledge_nodes;
  version_id text;
  seq int;
begin
  if platform_copy and not exists (
    select from jsonb_array_elements(new.payload#>'{state,addedKnowledgeCandidates}') candidate
      where candidate ? 'replacedCoverageIds'
  ) then return new; end if;
  if not exists(select from public.courses c join public.profiles u on u.id=c.author_user_id
    where c.id=new.course_id and c.class_scoped<>platform_copy and c.course_type='standard'
      and (not platform_copy or c.lifecycle<>'archived') and c.author_user_id=new.author_user_id and u.role in ('teacher','admin')) then
    raise insufficient_privilege;
  end if;
  for item in select value from jsonb_array_elements(new.payload#>'{state,addedKnowledgeCandidates}')
  loop
    if platform_copy and not item ? 'replacedCoverageIds' then continue; end if;
    point:=item->>'id';
    body:=coalesce(new.payload#>>array['state','learningNotes',point],item->>'description','');
    if point is null or point not like 'draft-%' or btrim(coalesce(item->>'title',''))='' then
      raise invalid_parameter_value;
    end if;
    select * into prior from public.knowledge_nodes where id=point for update;
    if found then
      if prior.scope<>'user' or prior.owner_id is distinct from new.author_user_id::text or prior.status<>'active'
        or not prior.provenance @> jsonb_build_array(jsonb_build_object('source','class-course','courseId',new.course_id))
        then raise insufficient_privilege; end if;
      if (prior.title,prior.description) is not distinct from (item->>'title',body) then continue; end if;
      select version+1 into strict seq from public.knowledge_node_revisions where id=prior.current_revision_id and node_id=point;
      version_id:='revision-'||gen_random_uuid()::text;
      update public.knowledge_nodes set title=item->>'title',description=body,
        current_revision_id=version_id,updated_at=now() where id=point;
    else
      seq:=1;
      version_id:=point||':r1';
      insert into public.knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,owner_id,provenance,current_revision_id,status)
      values(point,item->>'title',body,'conceptual','[]','user',new.author_user_id::text,
        jsonb_build_array(jsonb_build_object('source','class-course','courseId',new.course_id)),version_id,'active');
    end if;
    insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,
      created_by,previous_revision_id,change_reason)
    values(version_id,point,seq,item->>'title',body,coalesce(prior.node_type,'conceptual'),
      coalesce(prior.mastery_criteria,'[]'::jsonb),new.author_user_id::text,prior.current_revision_id,'Class point draft');
  end loop;
  return new;
end $$;

create or replace function private.verify_class_point_copy_sources() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  platform_copy boolean:=new.payload->>'classPointVersion' is distinct from '1';
  item jsonb;
  source_id text;
  revision text;
  saved text;
  current_id text;
  prior text;
begin
  if platform_copy and not exists (
    select from jsonb_array_elements(new.payload#>'{state,addedKnowledgeCandidates}') candidate
      where candidate ? 'replacedCoverageIds'
  ) then return new; end if;
  for item in select value from jsonb_array_elements(new.payload#>'{state,addedKnowledgeCandidates}') loop
    if platform_copy and not item ? 'replacedCoverageIds' then continue; end if;
    if platform_copy and not item ? 'copiedFrom' then raise insufficient_privilege; end if;
    source_id:=item#>>'{copiedFrom,nodeId}';
    revision:=item#>>'{copiedFrom,revisionId}';
    select revision_id into saved from private.class_point_copy_sources where node_id=item->>'id';
    if saved is null and not item ? 'copiedFrom' then continue; end if;
    if source_id is null or revision is null or (saved is not null and saved<>revision)
      then raise insufficient_privilege; end if;
    select n.current_revision_id into current_id from public.knowledge_nodes n
      join public.knowledge_node_revisions v on n.id=v.node_id and v.id=revision
      where n.id=source_id and n.scope='global' and n.status='active' for share of n;
    if not found then raise insufficient_privilege; end if;
    if saved is null then
      prior:=case when tg_op='UPDATE' then old.payload#>>array['state','pointReferences',source_id,'revisionId'] end;
      if revision is distinct from prior and revision is distinct from current_id then raise insufficient_privilege; end if;
      insert into private.class_point_copy_sources(node_id,revision_id) values(item->>'id',revision);
    end if;
  end loop;
  return new;
end $$;

create or replace view public.class_draft_map_points with(security_invoker=true) as
select d.author_user_id viewer_id,d.course_id,d.revision,n.id node_id,v.id revision_id,v.title,v.description,v.node_type
from public.course_authoring_drafts d
join public.courses c on c.id=d.course_id and c.author_user_id=d.author_user_id
join public.profiles u on u.id=d.author_user_id and u.role in ('teacher','admin')
cross join lateral jsonb_array_elements(d.payload#>'{state,addedKnowledgeCandidates}') item
join public.knowledge_nodes n on n.id=item->>'id' and n.owner_id=d.author_user_id::text
join public.knowledge_node_revisions v on v.id=n.current_revision_id and v.node_id=n.id
where c.lifecycle<>'archived' and ((c.class_scoped and d.payload->>'classPointVersion'='1')
    or (not c.class_scoped and item ? 'replacedCoverageIds' and item ? 'copiedFrom'))
  and n.scope='user' and n.status='active' and n.provenance @>
    jsonb_build_array(jsonb_build_object('source','class-course','courseId',d.course_id))
  and not exists(select from public.class_course_point_positions p where p.course_id=d.course_id and p.node_revision_id=v.id);

notify pgrst, 'reload schema';
