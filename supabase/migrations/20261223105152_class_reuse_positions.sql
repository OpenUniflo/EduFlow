create or replace function public.reusable_point_revisions(p_actor uuid, p_points jsonb, p_audience text)
returns table(id text,title text,description text,current_revision_id text,revision_id text,authored boolean)
language sql stable security definer set search_path='' as $$
  -- Each private ancestor must be owned by the author, and the original
  -- library license must allow this audience. A cycle never reaches a root.
  with recursive chain as (
    select req.node_id as origin, r.id as pin, n.id, r.id as revision_id, array[n.id] as seen
    from jsonb_to_recordset(p_points) as req(node_id text,revision_id text)
    join public.knowledge_nodes n on n.id=req.node_id
    join public.knowledge_node_revisions r on r.node_id=n.id and r.id=coalesce(req.revision_id,n.current_revision_id)
    union all
    select q.origin,q.pin,r.node_id,r.id,q.seen||r.node_id
    from chain q join private.class_point_copy_sources s on s.node_id=q.id
    join public.knowledge_node_revisions r on r.id=s.revision_id
    where not (r.node_id=any(q.seen))
  ), checks as (
    select q.origin,q.pin, bool_or(s.node_id is null) as rooted, bool_and(coalesce(
      n.status='active' and (
        (n.scope='global' and g.revoked_at is null and (g.expires_at is null or g.expires_at>statement_timestamp())
         and case p_audience when 'public' then g.allow_public when 'class' then g.allow_class
           when 'draft' then g.allow_class or g.allow_public else false end)
        or (n.scope='user' and p_audience in ('class','draft') and n.owner_id=p_actor::text
          and exists(select from public.courses c where c.author_user_id=p_actor and c.lifecycle<>'archived'
            and n.provenance @> jsonb_build_array(jsonb_build_object('source','class-course','courseId',c.id))))
      ),false)) as permitted
    from chain q join public.knowledge_nodes n on n.id=q.id
    left join private.class_point_copy_sources s on s.node_id=q.id
    left join private.point_reuse_rights g on g.revision_id=q.revision_id
    group by q.origin,q.pin
  )
  select n.id,r.title,r.description,n.current_revision_id,r.id,n.scope='user'
  from checks q join public.knowledge_nodes n on n.id=q.origin
  join public.knowledge_node_revisions r on r.id=q.pin and r.node_id=n.id
  join public.profiles u on u.id=p_actor and u.role in ('teacher','admin')
  where q.permitted and q.rooted
$$;

CREATE OR REPLACE FUNCTION public.pin_class_point_reference()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  point jsonb;
  original public.knowledge_node_revisions;
  source_id text;
  requested text;
  shared boolean;
begin
  select ch->'nodes'->(new.position-1) into strict point
  from public.class_course_editions e, jsonb_array_elements(e.course_map->'chapters') ch
  where e.course_id=new.course_id and e.revision=new.revision and ch->>'id'=new.chapter_id;
  source_id:=point->>'id';
  requested:=point->>'revisionId';
  select scope='global' into strict shared from public.knowledge_nodes where id=source_id and status='active';
  if not shared and requested is null then
    return new;
  end if;
  -- A pin is always checked against this course's actual author and audience.
  if not exists(select from public.courses c cross join lateral
      public.reusable_point_revisions(c.author_user_id,jsonb_build_array(
        jsonb_build_object('node_id',source_id,'revision_id',requested)),'class') allowed
      where c.id=new.course_id and allowed.revision_id=requested) then
    raise insufficient_privilege;
  end if;
  select * into original from public.knowledge_node_revisions where id=requested and node_id=source_id;
  if not found or point->>'title' is distinct from original.title or (point->>'content') is null or
     (original.description<>'' and point->>'content'<>original.description and
      not starts_with(point->>'content',original.description||E'\n\n')) then
    raise invalid_parameter_value;
  end if;
  new.node_revision_id:=requested;
  return new;
end $function$;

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

create or replace function private.check_class_copy_release() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select from public.knowledge_node_revisions v
    join public.courses c on c.id=new.course_id
    cross join lateral public.reusable_point_revisions(c.author_user_id,
      jsonb_build_array(jsonb_build_object('node_id',v.node_id,'revision_id',v.id)),'class') allowed
    where v.id=new.node_revision_id)
  then raise insufficient_privilege; end if;
  return new;
end $$;

CREATE OR REPLACE FUNCTION public.publish_class_course(p_actor uuid, p_class uuid, p_course text, p_revision integer, p_map jsonb, p_tasks jsonb, p_mode text, p_expected_members uuid[], p_request uuid, p_expected jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  item record;
  frozen jsonb;
  pinned text;
begin
  if p_mode is null or p_mode not in ('update','new-round','reissue') or
     p_request is null or jsonb_typeof(p_tasks) is distinct from 'array' or
     jsonb_typeof(p_map->'chapters') is distinct from 'array' or
     jsonb_typeof(p_expected) is distinct from 'object' then raise invalid_parameter_value; end if;
  if not exists(select 1 from public.profiles where id=p_actor and role in ('teacher','admin')) then
    raise insufficient_privilege;
  end if;
  if not exists(
    select 1 from jsonb_array_elements(p_map->'chapters') ch,
      jsonb_array_elements(ch->'nodes') nd
    where btrim(coalesce(nd->>'content','')) <> '' or nd ? 'revisionId' or exists(select from jsonb_array_elements(p_map->'courseMicro') activity
      where activity->>'pointId'=nd->>'id' and activity ? 'draftId')
      or exists(select 1 from jsonb_array_elements(nd->'tasks') t
        join jsonb_array_elements(p_tasks) issued on issued->>'id'=t->>'id')
  ) then raise invalid_parameter_value; end if;

  -- Locks teacher, roster, course and draft, verifies expected rounds and inserts
  -- the frozen edition. An empty task array issues no assignment or fake round.
  perform public.publish_selected_class_tasks(p_actor,p_class,p_course,p_revision,
    p_map,p_tasks,p_mode,p_expected_members,p_request,p_expected);
  select course_map into strict frozen from public.class_course_editions
    where course_id=p_course and revision=p_revision;
  if frozen is distinct from p_map then raise serialization_failure; end if;
  for item in
    select ch->>'id' as chapter_id, nd.value as point, nd.ordinality as pos
    from jsonb_array_elements(frozen->'chapters') ch,
         jsonb_array_elements(ch->'nodes') with ordinality nd
  loop
    select n.current_revision_id into pinned from public.knowledge_nodes n
      join public.knowledge_node_revisions v on v.id=n.current_revision_id and v.node_id=n.id
      where n.id=item.point->>'id' and n.status='active' and
        (n.scope='global' or (n.scope='user' and n.owner_id=p_actor::text and
          (item.point ? 'revisionId' or n.provenance @> jsonb_build_array(jsonb_build_object('source','class-course','courseId',p_course)))))
      for share of n;
    if pinned is null then raise insufficient_privilege; end if;
    insert into public.class_course_point_positions(course_id,revision,chapter_id,position,node_revision_id)
      values(p_course,p_revision,item.chapter_id,item.pos,pinned) on conflict do nothing;
  end loop;
  insert into public.class_course_access(class_id,student_id,course_id,revision)
    select p_class,m.student_id,p_course,p_revision from public.teaching_class_members m
      where m.class_id=p_class and m.student_id=any(p_expected_members)
    on conflict do nothing;
end $function$;

create or replace view public.class_map_points with (security_invoker=true) as
 WITH scopes AS (
         SELECT DISTINCT ON (a_1.student_id, a_1.class_id, a_1.course_id) a_1.student_id AS viewer_id,
            a_1.class_id,
            a_1.course_id,
            a_1.revision,
            false AS authored
           FROM class_course_access a_1
             JOIN teaching_class_members m USING (class_id, student_id)
          ORDER BY a_1.student_id, a_1.class_id, a_1.course_id, a_1.revision DESC
        ), audience AS (
         SELECT scopes.viewer_id,
            scopes.class_id,
            scopes.course_id,
            scopes.revision,
            scopes.authored
           FROM scopes
        UNION ALL
         SELECT c_1.author_user_id,
            NULL::uuid AS uuid,
            p_1.course_id,
            max(p_1.revision) AS max,
            true
           FROM class_course_publications p_1
             JOIN courses c_1 ON c_1.id = p_1.course_id
             JOIN profiles u ON u.id = c_1.author_user_id AND (u.role = ANY (ARRAY['teacher'::text, 'admin'::text]))
          GROUP BY c_1.author_user_id, p_1.course_id
        )
 SELECT DISTINCT a.viewer_id,
    a.authored,
    a.class_id,
    a.course_id,
    a.revision,
    n.id AS node_id,
    v.id AS revision_id,
    v.title,
    v.description,
    v.node_type
   FROM audience a
     JOIN courses c ON c.id = a.course_id
     JOIN class_course_point_positions p ON p.course_id = a.course_id AND p.revision = a.revision
     JOIN knowledge_node_revisions v ON v.id = p.node_revision_id
     JOIN knowledge_nodes n ON n.id = v.node_id
  WHERE c.lifecycle <> 'archived'::text AND n.scope = 'user'::text AND n.status = 'active'::text AND n.owner_id = c.author_user_id::text AND n.provenance @> jsonb_build_array(jsonb_build_object('source', 'class-course'));
notify pgrst,'reload schema';
