-- Keep assessment identities private and separate from the learner-visible
-- paths. Never backfill an older edition from a present-day evaluator.
alter table private.platform_editions add column micro_basis jsonb;

create function private.bind_edition_micro() returns trigger
language plpgsql security definer set search_path='' as $$
declare complete boolean;
begin
  if new.course_map is null then return new; end if;
  if jsonb_typeof(new.content->'paths') is distinct from 'array' then
    raise exception 'Incomplete edition Micro manifest' using errcode='23514';
  end if;
  select coalesce(jsonb_object_agg(s.id,jsonb_build_array(p.id,u.id,p.revision,
      encode(v.content_digest,'hex'),encode(v.rule_digest,'hex'))) filter(where s.id is not null),'{}'),
    bool_and((p.id is not null and u.id is not null and s.id is not null and v.rule_digest is not null
        and path-'units'=to_jsonb(p) and unit-'steps'=to_jsonb(u) and step=to_jsonb(s)) is true)
    into new.micro_basis,complete
  from jsonb_array_elements(new.content->'paths') path
  left join lateral jsonb_array_elements(nullif(path->'units','null')) unit on unit->'required'='true'
  left join lateral jsonb_array_elements(nullif(unit->'steps','null')) step on true
  left join public.micro_learning_paths p on p.id=path->>'id' and p.mode='learn' and not p.class_edition
    and ((p.scope='global' and p.course_id is null) or (p.scope='course' and p.course_id=new.course_id))
  left join public.micro_units u on u.id=unit->>'id' and u.path_id=p.id and u.required
  left join public.micro_steps s on s.id=step->>'id' and s.unit_id=u.id
  left join private.micro_step_versions v on (v.path_id,v.unit_id,v.step_id)=(p.id,u.id,s.id)
  where path->>'mode'='learn';
  if complete is false then raise exception 'Edition Micro changed' using errcode='40001'; end if;
  return new;
end $$;
revoke all on function private.bind_edition_micro() from public,anon,authenticated,service_role;
create trigger bind_edition_micro before insert on private.platform_editions
  for each row execute function private.bind_edition_micro();

-- Preserve NULL for people who have no older enrollment. The RLS view uses
-- that case to display the current published catalog. A broken older binding
-- must instead return false, including for other paths from the same course.
create or replace function private.edition_path(student uuid,course text,path text,version integer)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from jsonb_array_elements(case when jsonb_typeof(e.content->'paths')='array'
      then e.content->'paths' else '[]' end) item
    join public.micro_learning_paths p on p.id=path and p.course_id=course and p.scope='course'
      and not p.class_edition and p.revision=version and p.knowledge_id=item->>'knowledge_id'
    where e.content#>>'{courses,id}'=c.id and e.content#>>'{courses,revision}'=a.revision
      and item->>'course_id'=a.course_id and item->>'scope'='course' and item->>'id'=path
      and item->>'revision'=version::text and item->'class_edition'='false'
      and item->>'status'='published' and item->>'mode'=p.mode)
  from private.platform_enrollments a
  left join private.platform_editions e using(course_id,revision)
  join public.courses c on c.id=a.course_id and not c.class_scoped and c.course_type='standard'
  where a.student_id=student and a.course_id=course and c.lifecycle='published' and c.revision<>a.revision
    and not exists(select from public.micro_learning_paths p where p.id=path and p.class_edition)
$$;

-- Authorized retired additions already have an RLS read and write path.
-- Keep the exact same digest algorithm for their native steps. This private
-- view conveys no learner rights. The receipt and all reads still check the
-- individual enrollment, path and version.
do $$
declare source text:=pg_get_viewdef('private.native_micro_step_versions'::regclass,true);
  predicate text:='p.status = ''published''::text';
begin
  if array_length(string_to_array(source,predicate),1)<>2 then raise exception 'Unexpected native Micro scope'; end if;
  execute 'create or replace view private.native_micro_step_versions as '||replace(source,predicate,$scope$(
    p.status='published' or (p.status='archived' and not p.class_edition and p.scope='course'
      and exists(select from private.platform_enrollments a where a.course_id=p.course_id
        and private.edition_path(a.student_id,a.course_id,p.id,p.revision) is true)))$scope$);
end $$;

-- The same account may have a different requirement at the very same point
-- in each course. The caller must also intersect availability with RLS-visible
-- paths. A null path is an explicit empty set or a missing original contract.
create function public.issued_platform_micro(p_actor uuid,p_courses text[])
returns table(course_id text,course_revision text,point_id text,binding text,
  path_id text,path_revision integer,source_course_id text,required boolean,
  available boolean,started boolean,completed_at timestamptz,original_title text,estimated_minutes integer)
language sql stable security definer set search_path='' as $$
with selected as materialized (
  select c.id,coalesce(a.revision,c.revision) revision,e.content,e.course_map,e.micro_basis,
    e.course_id is not null or a.course_id is not null
      or exists(select from private.platform_editions prior where prior.course_id=c.id) as frozen,
    (e.content#>>'{courses,id}'=c.id and e.content#>>'{courses,revision}'=e.revision
      and jsonb_typeof(e.content->'curriculum_coverages')='array'
      and jsonb_typeof(e.content->'paths')='array') is true as valid
  from public.courses c
  left join private.platform_enrollments a on a.course_id=c.id and a.student_id=p_actor
  left join private.platform_editions e on e.course_id=c.id and e.revision=coalesce(a.revision,c.revision)
  where c.id=any(p_courses) and c.course_type='standard' and c.lifecycle='published' and not c.class_scoped
    and exists(select from public.profiles where id=p_actor)
), points as (
  select distinct c.id,c.revision,pos->>'node_id' as node
  from selected c cross join lateral jsonb_array_elements(case
    when jsonb_typeof(c.content->'curriculum_coverages')='array' then c.content->'curriculum_coverages' else '[]' end) pos
  where c.valid and pos->>'course_id'=c.id and pos->>'node_id' is not null
  union
  select c.id,c.revision,x.node_id from selected c join public.curriculum_coverages x on x.course_id=c.id
    where not c.valid
), entries as materialized (
  select c.id,c.revision,path->>'knowledge_id' as node,path,c.micro_basis,
    (c.valid and path->'class_edition'='false' and path->>'status'='published' and path?'course_id'
      and ((path->>'scope'='global' and path->>'course_id' is null) or
           (path->>'scope'='course' and path->>'course_id'=c.id))
      and path->>'id'<>'' and count(*) over (partition by c.id,path->>'id')=1
      and path->>'revision' ~ '^[1-9][0-9]{0,8}$' and jsonb_typeof(path->'required')='boolean'
      and path->>'mode' in ('learn','review','apply','transfer')
      and jsonb_typeof(path->'units')='array') is true as valid
  from selected c cross join lateral jsonb_array_elements(case
    when jsonb_typeof(c.content->'paths')='array' then c.content->'paths' else '[]' end) path
), frozen as materialized (
  select e.id,e.revision,e.node,e.path,e.micro_basis
  from entries e join points pt on pt.id=e.id and pt.node=e.node
  where e.valid and e.path->>'mode'='learn'
), expected as (
  select pt.id,pt.node from points pt join selected c on c.id=pt.id
  where c.frozen and (not c.valid or exists(select from entries e where e.id=c.id and
    (coalesce(e.node,'')='' or (e.node=pt.node and not e.valid))))
  union
  select c.id,n->>'id' as node from selected c cross join lateral jsonb_array_elements(
    case when jsonb_typeof(c.course_map->'chapters')='array' then c.course_map->'chapters' else '[]' end) chapter
  cross join lateral jsonb_array_elements(case when jsonb_typeof(chapter->'nodes')='array' then chapter->'nodes' else '[]' end) n
  where n->'requiredBaseMicro'='true' and not exists(select from frozen f where f.id=c.id
    and f.node=n->>'id' and f.path->>'course_id' is null and f.path->'required'='true')
  union
  select c.id,p->>'pointId' from selected c cross join lateral jsonb_array_elements(
    case when jsonb_typeof(c.course_map->'courseMicro')='array' then c.course_map->'courseMicro' else '[]' end) p
  where p->'required'='true' and not exists(select from frozen f where f.id=c.id and f.node=p->>'pointId'
    and f.path->>'course_id'=c.id and f.path->'required'='true')
), steps as (
  select f.id,f.revision,f.node,f.path->>'id' as path_id,(f.path->>'revision')::integer as version,
    f.path->>'course_id' as source,f.path->'required'='true' as required,
    unit->>'id' as unit_id,step->>'id' as step_id,
    case when f.micro_basis is not null then b.item->>3
      when v.content_digest is not null and to_jsonb(s)=step and to_jsonb(u)=unit-'steps'
        and (step#>>'{interaction,type}') is distinct from 'h5p'
        and not exists(select from public.micro_step_criteria k where k.step_id=s.id)
        then encode(v.content_digest,'hex') end as content_key,
    case when f.micro_basis is not null then b.item->>4 else encode(v.rule_digest,'hex') end as rule_key,
    (p.id is not null and n.id is not null and v.content_digest is not null
      and (f.micro_basis is null or (b.item=jsonb_build_array(p.id,u.id,p.revision,
        encode(v.content_digest,'hex'),encode(v.rule_digest,'hex'))))
      and jsonb_array_length(case when jsonb_typeof(unit->'steps')='array' then unit->'steps' else '[]' end)=(select count(*) from public.micro_steps x where x.unit_id=u.id)
      and (select count(*) from jsonb_array_elements(case when jsonb_typeof(f.path->'units')='array' then f.path->'units' else '[]' end) x where x->'required'='true')
        =(select count(*) from public.micro_units x where x.path_id=p.id and x.required)) is true as current_version
  from frozen f
  left join lateral jsonb_array_elements(case when jsonb_typeof(f.path->'units')='array' then f.path->'units' else '[]' end) unit
    on unit->'required'='true'
  left join lateral jsonb_array_elements(case when jsonb_typeof(unit->'steps')='array' then unit->'steps' else '[]' end) step on true
  left join lateral (select f.micro_basis->(step->>'id') as item) b
    on b.item->>0=f.path->>'id' and b.item->>1=unit->>'id' and b.item->>2=f.path->>'revision'
  left join public.knowledge_nodes n on n.id=f.node and n.status='active'
  left join public.micro_learning_paths p on p.id=f.path->>'id' and p.knowledge_id=f.node
    and p.course_id is not distinct from (f.path->>'course_id') and p.revision::text=f.path->>'revision'
    and (p.status='published' or (p.status='archived' and private.edition_path(p_actor,f.id,p.id,p.revision) is true))
    and not p.class_edition and p.mode='learn' and p.scope=f.path->>'scope' and to_jsonb(p.required)=f.path->'required'
  left join public.micro_units u on u.path_id=p.id and u.id=unit->>'id' and u.required
  left join public.micro_steps s on s.unit_id=u.id and s.id=step->>'id'
  left join private.micro_step_versions v on (v.path_id,v.unit_id,v.step_id)=(p.id,u.id,s.id)
), legacy as (
  -- A migration signature describes that exact course addition only. An
  -- unrelated global path published later must not join this obligation.
  select c.id,c.revision,l.knowledge_id node,l.path_id,l.revision as version,l.signature,
    l.current_revision_id=n.current_revision_id and p.revision=l.revision and not p.class_edition
      and p.mode='learn' and p.required and p.scope='course' and p.status='published'
      and p.knowledge_id=l.knowledge_id and p.course_id=c.id as valid
  from selected c join private.legacy_course_micro l on l.course_id=c.id
  left join public.knowledge_nodes n on n.id=l.knowledge_id and n.status='active' and n.scope='global'
  left join public.micro_learning_paths p on p.id=l.path_id
  where not c.frozen and exists(select from public.curriculum_coverages x where x.course_id=c.id and x.node_id=l.knowledge_id)
), live_points as (
  -- The current curriculum is the only source for never-frozen courses.
  -- An unsigned or withdrawn mandatory definition is not proof of an
  -- empty list. A practice-only point has no mandatory Micro by default.
  select pt.*,exists(select from public.micro_learning_paths p
    where p.course_id=pt.id and p.knowledge_id=pt.node and p.scope='course' and p.mode='learn'
      and p.required and not p.class_edition and p.status in ('published','archived')
      and not exists(select from legacy l where l.id=pt.id and l.node=pt.node and l.path_id=p.id)) as conflict
  from points pt join selected c on pt.id=c.id and not c.frozen
), retained as (
  select l.*,s.id as step_id,u.id as unit_id,v.content_digest,v.rule_digest,
    sha256(convert_to((jsonb_agg(jsonb_build_array(u.id,u.position,s.id,s.position,
      encode(v.content_digest,'hex'),encode(v.rule_digest,'hex')))
      over (partition by l.id,l.path_id order by u.id,s.id rows between unbounded preceding and unbounded following))::text,'UTF8'))
       =l.signature as matches
  from legacy l left join public.micro_units u on u.path_id=l.path_id and u.required
  left join public.micro_steps s on s.unit_id=u.id
  left join private.micro_step_versions v on (v.path_id,v.unit_id,v.step_id)=(l.path_id,u.id,s.id)
), requirements as (
  select s.*,'edition'::text as origin from steps s
  union all
  select l.id,l.revision,l.node,l.path_id,l.version,l.id,true,l.unit_id,l.step_id,
    case when l.matches and l.valid then encode(l.content_digest,'hex') end,encode(l.rule_digest,'hex'),
    l.valid and l.matches,'legacy' from retained l
  union all
  -- Unfrozen courses can also offer their currently published electives.
  -- These are never inferred historical obligations or a global fallback.
  select l.id,l.revision,l.node,p.id,p.revision,l.id,false,u.id,s.id,
    encode(v.content_digest,'hex'),encode(v.rule_digest,'hex'),v.step_id is not null,'legacy'
  from live_points l
  join public.knowledge_nodes n on n.id=l.node and n.status='active' and n.scope='global'
  join public.micro_learning_paths p on p.course_id=l.id and p.knowledge_id=l.node and p.scope='course'
    and p.status='published' and p.mode='learn' and not p.class_edition and not p.required
  join public.micro_units u on u.path_id=p.id and u.required
  left join public.micro_steps s on s.unit_id=u.id
  left join private.micro_step_versions v on (v.path_id,v.unit_id,v.step_id)=(p.id,u.id,s.id)
  where not l.conflict and not exists(select from legacy x where x.path_id=p.id)
), progress as (
  select r.id,r.revision,r.node,r.origin,r.path_id,r.version,r.source,r.required,
    bool_and(r.current_version is true and r.content_key is not null and r.rule_key is not null),
    bool_or(a.earned is not null or (r.current_version is true and g.started_at is not null)),
    case when bool_and(a.earned is not null) then max(a.earned) end as earned_at
  from requirements r
  left join public.user_micro_path_progress g on g.user_id=p_actor and g.path_id=r.path_id
  left join lateral (
    select min(t.occurred_at) as earned from public.micro_step_attempts t
    join private.micro_revision_proofs proof on proof.attempt_id=t.id and proof.source_course_id is not distinct from r.source
      and encode(proof.content_digest,'hex')=r.content_key and encode(proof.rule_digest,'hex')=r.rule_key
    where t.user_id=p_actor and t.knowledge_id=r.node and t.path_id=r.path_id
      and t.unit_id=r.unit_id and t.step_id=r.step_id and t.completion_accepted and t.action_run_id is null
      and t.path_revision<=r.version
  ) a on true
  group by r.id,r.revision,r.node,r.origin,r.path_id,r.version,r.source,r.required
)
-- Retain only display metadata for proven completions. A historical item
-- may contribute to the segment without granting a link to a newer version.
select p.*,case when jsonb_typeof(f.path->'title')='string' then f.path->>'title' end,
  case when f.path->>'estimated_minutes' ~ '^[1-9][0-9]{0,8}$' then (f.path->>'estimated_minutes')::integer end
from progress p left join frozen f on p.earned_at is not null and p.origin='edition' and p.required
  and f.id=p.id and f.revision=p.revision and f.node=p.node and f.path->>'id'=p.path_id
union all
select pt.id,pt.revision,pt.node,
  case when jsonb_typeof(c.content->'paths')='array' and x.node is null then 'empty' else 'unknown' end,
  null,null,null,false,false,false,null,null,null
from points pt join selected c on c.id=pt.id left join expected x on x.id=pt.id and x.node=pt.node
where c.frozen and (x.node is not null or not exists(select from frozen f where f.id=pt.id and f.node=pt.node))
union all
select l.id,l.revision,l.node,case when l.conflict then 'unknown' else 'legacy' end,
  null,null,null,false,false,false,null,null,null
from live_points l where l.conflict or not exists(select from progress p where p.id=l.id and p.node=l.node)
$$;
revoke all on function public.issued_platform_micro(uuid,text[]) from public,anon,authenticated;
grant execute on function public.issued_platform_micro(uuid,text[]) to service_role;

-- A class can issue the same physical path that independently belongs to
-- a platform course or the shared map. A cursor alone is not an enrollment.
alter table public.user_micro_path_progress add column started_in_class boolean not null default false;
-- A removed membership must not delete an original receipt, prevent removal,
-- or reinterpret history as a platform attempt. Never expose a grant via '*'.
create table private.issued_micro_attempts(
  attempt_id uuid primary key references public.micro_step_attempts(id) on delete cascade,
  access_id uuid not null
);
alter table private.issued_micro_attempts enable row level security;
revoke all on private.issued_micro_attempts from public,anon,authenticated,service_role;
-- Observations are a service-only log. A visit and its replay retain the grant.
alter table public.learning_step_observations add column class_access_id uuid;

-- Keep the existing path RLS unchanged. An exact grant is a write context,
-- never a second way for the browser to list platform paths.
create function public.require_micro_context(p_student uuid,p_course text,p_node text,
  p_version uuid,p_nodes text[],p_path text,p_step text)
returns uuid language plpgsql security definer set search_path='' as $$
declare issued integer;
begin
  if not exists(select from public.class_course_access where id=p_version)
    and not exists(select from public.courses where id=p_course and class_scoped)
    and not exists(select from public.micro_learning_paths where id=p_path and class_edition) then
    perform public.assert_personal_route_micro_v2(p_student,p_course,p_node,p_version,p_nodes);
    return null;
  end if;
  select a.revision into issued from public.class_course_access a
    join public.teaching_class_members m on (m.class_id,m.student_id)=(a.class_id,a.student_id)
    join public.courses c on c.id=a.course_id and c.lifecycle<>'archived'
    where a.id=p_version and a.student_id=p_student and a.course_id=p_course for share of a,m,c;
  if not found or p_nodes is distinct from array[p_node] then raise insufficient_privilege; end if;
  perform from public.micro_learning_paths where id=p_path and knowledge_id=p_node and status='published' for share;
  if not found then raise insufficient_privilege; end if;
  perform from public.micro_units u join public.micro_steps s on s.unit_id=u.id
    where u.path_id=p_path and u.required order by u.id,s.id for share of u,s;
  perform from public.micro_units u join public.micro_steps s on s.unit_id=u.id
    join public.micro_step_criteria m on m.step_id=s.id where u.path_id=p_path and u.required for share of m;
  perform from public.micro_units u join public.micro_steps s on s.unit_id=u.id
    join public.h5p_contents h on h.id=s.interaction->>'contentRef'
    where u.path_id=p_path and u.required and s.interaction->>'type'='h5p' for share of h;
  if not exists(
    select from private.issued_micro_step_status f
    where (f.course_id,f.revision,f.node_id,f.path_id)=(p_course,issued,p_node,p_path)
    having bool_and(f.available and (f.source_course_id is null or f.source_course_id=p_course))
      and bool_or(p_step is null or f.step_id=p_step)
      and count(*)=(select count(*) from public.micro_units u left join public.micro_steps s on s.unit_id=u.id
        where u.path_id=p_path and u.required)
  ) then raise insufficient_privilege; end if;
  return p_version;
end $$;
revoke all on function public.require_micro_context from public,anon,authenticated;
grant execute on function public.require_micro_context to service_role;

create or replace function public.assert_micro_context(p_student uuid,p_course text,p_node text,
  p_version uuid,p_nodes text[],p_path text) returns void language plpgsql security definer set search_path='' as $$
begin
  perform public.require_micro_context(p_student,p_course,p_node,p_version,p_nodes,p_path,null);
end $$;

create function private.check_issued_micro_observation() returns trigger
language plpgsql security definer set search_path='' as $$
declare node text;
begin
  perform pg_advisory_xact_lock(hashtextextended('micro-event:'||new.user_id::text||':'||new.event_id::text,0));
  if new.class_access_id is not null then
    select knowledge_id into node from public.micro_learning_paths
      where id=new.path_id and revision=new.path_revision and status='published' for share;
    if not found or new.choice_id is not null or
      public.require_micro_context(new.user_id,new.course_id,node,new.class_access_id,array[node],new.path_id,new.step_id)
        is distinct from new.class_access_id then raise insufficient_privilege; end if;
  elsif exists(select from public.micro_learning_paths where id=new.path_id and class_edition) then
    raise insufficient_privilege;
  end if;
  if exists(select from public.learning_step_observations o
    where (o.user_id,o.event_id)=(new.user_id,new.event_id) and
      (o.class_access_id,o.course_id,o.path_id,o.path_revision,o.step_id,o.visit_id)
      is distinct from (new.class_access_id,new.course_id,new.path_id,new.path_revision,new.step_id,new.visit_id))
    then raise unique_violation; end if;
  return new;
end $$;
revoke all on function private.check_issued_micro_observation() from public,anon,authenticated,service_role;
create trigger check_issued_micro_observation before insert on public.learning_step_observations
  for each row execute function private.check_issued_micro_observation();

-- Preserve the established route writers (including visits and Action calls).
-- The authenticated version is either an exact class grant or a personal
-- route. Never infer a class grant just because a path happens to be shared.
do $$
declare fn text; body text; old text; resolved text; checked text; pos integer;
begin
  foreach fn in array array['start_micro_for_route_v2','record_micro_step_attempt_v2','record_micro_step_completion_v2'] loop
    select pg_get_functiondef(oid) into strict body from pg_proc where pronamespace='public'::regnamespace and proname=fn;
    old:=case when fn='start_micro_for_route_v2' then 'public.micro_edition_match' else 'private.edition_path' end;
    old:='coalesce('||old||'(p_user_id,course_id,id,revision),status=''published'')';
    if strpos(body,old)=0 then raise exception 'Unexpected Micro path check in %',fn; end if;
    body:=replace(body,old,'('||old||$grant$ or (status='published' and exists(
      select from public.class_course_access a where a.student_id=p_user_id and a.id=p_expected_version_id
        and a.course_id=p_context_course_id)))$grant$);
    body:=replace(body,'declare','declare issued_access uuid;');
    checked:=case when fn='record_micro_step_completion_v2' then 'path_record' else 'p' end;
    old:='perform public.assert_micro_context(p_user_id,effective_course,'||checked||
      '.knowledge_id,p_expected_version_id,p_route_node_ids,p_path_id);';
    resolved:='issued_access:=public.require_micro_context(p_user_id,effective_course,'||checked||
      '.knowledge_id,p_expected_version_id,p_route_node_ids,p_path_id,'||
      case when fn='start_micro_for_route_v2' then 'null' else 'p_step_id' end||');';
    if strpos(body,old)=0 then raise exception 'Missing original context in %',fn; end if;
    body:=replace(body,old,resolved);

    if fn<>'record_micro_step_completion_v2' then
      old:='if effective_course is not null and not p.class_edition';
      if strpos(body,old)=0 then raise exception 'Missing course activation in %',fn; end if;
      body:=replace(body,old,'if issued_access is null and effective_course is not null and not p.class_edition');
    end if;
    if fn='record_micro_step_attempt_v2' then
      -- Revoke/move membership independently of immutable historical proof.
      body:=replace(body,'if previous.path_id<>p_path_id', $duplicate$if
        (select i.access_id from private.issued_micro_attempts i where i.attempt_id=previous.id)
          is distinct from issued_access or previous.path_id<>p_path_id$duplicate$);
      body:=replace(body,'returning * into attempt;', $attempt$returning * into attempt;
        if issued_access is not null then
          insert into private.issued_micro_attempts(attempt_id,access_id) values(attempt.id,issued_access);
        end if;$attempt$);
      body:=replace(body,'(c.class_scoped or p.class_edition)', $issued$(c.class_scoped or p.class_edition
        or exists(select from public.class_course_access a where a.id=p_expected_version_id and a.student_id=p_user_id and a.course_id=c.id))$issued$);
      if strpos(body,'i.access_id from private.issued_micro_attempts')=0 or strpos(body,'values(attempt.id,issued_access)')=0
        then raise exception 'Unexpected Micro receipt checks'; end if;
    else
      -- The first insert records the origin. No update can turn a class
      -- cursor into a platform receipt or hide a genuine earlier start.
      old:='insert into user_micro_path_progress(user_id,path_id,status,';
      pos:=strpos(body,old);
      if pos=0 then raise exception 'Missing Micro cursor in %',fn; end if;
      body:=left(body,pos-1)||replace(replace(substr(body,pos),old,
        'insert into user_micro_path_progress(started_in_class,user_id,path_id,status,'),
        'values(p_user_id,p_path_id,','values(issued_access is not null,p_user_id,p_path_id,');
      if strpos(body,'values(issued_access is not null,p_user_id,p_path_id,')=0
        then raise exception 'Unexpected Micro cursor in %',fn; end if;
    end if;
    execute body;
  end loop;

  body:=pg_get_functiondef('private.pin_platform_start()'::regprocedure);
  old:='if tg_table_name=''user_micro_path_progress'' then';
  if strpos(body,old)=0 then raise exception 'Missing platform start guard'; end if;
  execute replace(body,old,old||' if new.started_in_class then return new; end if;');

  select pg_get_functiondef(oid) into strict body from pg_proc
    where pronamespace='private'::regnamespace and proname='publish_platform_tasks';
  old:='where p.course_id=c.id and p.class_edition is false';
  if strpos(body,old)=0 then raise exception 'Missing platform enrollment scan'; end if;
  execute replace(body,old,old||' and not x.started_in_class');
end $$;

-- Progress belongs to the signed-in learner. Align installations where
-- anonymous SELECT remained granted on these two RLS-protected tables.
revoke select on public.user_micro_path_progress, public.user_micro_unit_progress from anon;
notify pgrst,'reload schema';
