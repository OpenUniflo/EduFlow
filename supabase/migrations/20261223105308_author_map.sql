-- Store new standard editor points with the same private graph writer.
-- Public publication creates a separate identity without draft history.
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
      where candidate ? 'replacedCoverageIds' or (new.payload->>'platformPointVersion'='1' and candidate->>'id' like 'draft-knowledge-%')
  ) then return new; end if;
  if not exists(select from public.courses c join public.profiles u on u.id=c.author_user_id
    where c.id=new.course_id and c.class_scoped<>platform_copy and c.course_type='standard'
      and (not platform_copy or c.lifecycle<>'archived') and c.author_user_id=new.author_user_id and u.role in ('teacher','admin')) then
    raise insufficient_privilege;
  end if;
  for item in select value from jsonb_array_elements(new.payload#>'{state,addedKnowledgeCandidates}')
  loop
    if platform_copy and not item ? 'replacedCoverageIds' and not (coalesce(new.payload->>'platformPointVersion','')='1' and item->>'id' like 'draft-knowledge-%') then continue; end if;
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

CREATE OR REPLACE FUNCTION private.verify_class_point_copy_sources()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      where candidate ? 'replacedCoverageIds' or (new.payload->>'platformPointVersion'='1' and candidate->>'id' like 'draft-knowledge-%')
  ) then return new; end if;
  for item in select value from jsonb_array_elements(new.payload#>'{state,addedKnowledgeCandidates}') loop
    if platform_copy and not item ? 'replacedCoverageIds' and not (coalesce(new.payload->>'platformPointVersion','')='1' and item->>'id' like 'draft-knowledge-%') then continue; end if;
    if platform_copy and item ? 'replacedCoverageIds' and not item ? 'copiedFrom' then raise insufficient_privilege; end if;
    source_id:=item#>>'{copiedFrom,nodeId}';
    revision:=item#>>'{copiedFrom,revisionId}';
    select revision_id into saved from private.class_point_copy_sources where node_id=item->>'id';
    if saved is null and not item ? 'copiedFrom' then continue; end if;
    if source_id is null or revision is null or (saved is not null and saved<>revision)
      then raise insufficient_privilege; end if;
    select n.current_revision_id into current_id from public.knowledge_nodes n
      join public.knowledge_node_revisions v on n.id=v.node_id and v.id=revision
      where n.id=source_id and n.id<>item->>'id' and exists(
        select from public.reusable_point_revisions(new.author_user_id,jsonb_build_array(
          jsonb_build_object('node_id',source_id,'revision_id',revision)),'draft'))
      for share of n;
    if not found then raise insufficient_privilege; end if;
    if saved is null then
      prior:=case when tg_op='UPDATE' then old.payload#>>array['state','pointReferences',source_id,'revisionId'] end;
      if revision is distinct from prior and revision is distinct from current_id then raise insufficient_privilege; end if;
      insert into private.class_point_copy_sources(node_id,revision_id) values(item->>'id',revision);
    end if;
  end loop;
  return new;
end $function$;

-- An active maintenance grant, not a surviving lesson, owns the recovery link.
-- Never infer authorship from class membership or historical created_by.
create or replace view public.class_draft_map_points with(security_invoker=true) as
select c.author_user_id viewer_id,c.id course_id,coalesce(d.revision,0) revision,n.id node_id,
  v.id revision_id,v.title,v.description,v.node_type,not placed.present detached
from public.knowledge_nodes n
join public.knowledge_node_revisions v on v.id=n.current_revision_id and v.node_id=n.id
join public.courses c on c.author_user_id::text=n.owner_id and c.lifecycle<>'archived'
  and n.provenance @> jsonb_build_array(jsonb_build_object('source','class-course','courseId',c.id))
join public.profiles u on u.id=c.author_user_id and u.role in ('teacher','admin')
left join public.course_authoring_drafts d on d.course_id=c.id and d.author_user_id=c.author_user_id
cross join lateral (select exists(select from jsonb_array_elements(d.payload#>'{state,addedKnowledgeCandidates}') item
  where item->>'id'=n.id) as present) placed
where n.scope='user' and n.status='active' and (not placed.present or not exists(
  select from public.class_course_point_positions p where p.course_id=c.id and p.node_revision_id=v.id
    and p.revision=(select max(pub.revision) from public.class_course_publications pub where pub.course_id=c.id)));

-- One statement snapshot per page. The opaque version covers the whole set of
-- authorized immutable revisions so the client cannot mix pages across grants.
create function public.authorized_point_window(p_actor uuid,p_offset integer,p_size integer)
returns jsonb language sql stable security definer set search_path='' as $$
  with granted as materialized (
    select course_id,class_id,revision,node_id,revision_id,authored,false draft,false detached
      from public.class_map_points where viewer_id=p_actor
    union all
    select course_id,null,revision,node_id,revision_id,true,true,detached
      from public.class_draft_map_points where viewer_id=p_actor
  ), ranked as (
    select *,row_number() over(partition by draft order by course_id,class_id,node_id,revision_id) ordinal
    from granted
  ), page as (
    select r.*,v.title,v.description,v.node_type
    from ranked r join public.knowledge_node_revisions v on v.node_id=r.node_id and v.id=r.revision_id
    where r.ordinal>p_offset and r.ordinal<=p_offset+least(101,p_size)
  )
  select jsonb_build_object(
    'version',(select md5(coalesce(string_agg(to_jsonb(g)::text,',' order by draft,course_id,class_id,node_id,revision_id),'')) from granted g),
    'rows',coalesce((select jsonb_agg(to_jsonb(p) order by ordinal,draft) from page p),'[]'))
$$;

create function public.recover_author_point(p_actor uuid,p_course text,p_node text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',d.node_id,'revisionId',d.revision_id,'title',d.title,'description',d.description)
    || case when s.node_id is null then '{}'::jsonb else jsonb_build_object('copiedFrom',
      jsonb_build_object('nodeId',src.node_id,'revisionId',s.revision_id)) end
  from public.class_draft_map_points d
    left join private.class_point_copy_sources s on s.node_id=d.node_id
    left join public.knowledge_node_revisions src on src.id=s.revision_id
  where d.viewer_id=p_actor and d.course_id=p_course and d.node_id=p_node and d.detached
    and (s.node_id is null or exists(select from public.reusable_point_revisions(p_actor,
      jsonb_build_array(jsonb_build_object('node_id',src.node_id,'revision_id',s.revision_id)),'draft')))
$$;

-- Limit after checking authorization. Search is literal, never a PostgREST
-- expression. A selected revision is rechecked by the draft writer.
create function public.search_reusable_points(p_actor uuid,p_query text,p_offset integer)
returns table(id text,title text,current_revision_id text)
language sql stable security definer set search_path='' as $$
  select g.id,g.title,g.current_revision_id from public.knowledge_nodes n
  cross join lateral public.reusable_point_revisions(p_actor,jsonb_build_array(jsonb_build_object('node_id',n.id)),'draft') g
  where n.status='active' and (n.scope='global' or n.owner_id=p_actor::text)
    and strpos(lower(n.title), lower(p_query))>0
  order by g.title,g.id offset p_offset limit 31
$$;
revoke all on function public.authorized_point_window(uuid,integer,integer),
 public.recover_author_point(uuid,text,text),public.search_reusable_points(uuid,text,integer)
 from public,anon,authenticated;
grant execute on function public.authorized_point_window(uuid,integer,integer),
 public.recover_author_point(uuid,text,text),public.search_reusable_points(uuid,text,integer) to service_role;
notify pgrst,'reload schema';
