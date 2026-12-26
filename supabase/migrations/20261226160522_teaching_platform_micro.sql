-- The ordinary reader selects the student's existing edition first. The
-- teacher reader selects the course's current edition instead, independently
-- of enrollment. Both compare the same fixed steps, rules and legacy evidence.
create function private.platform_micro_requirements(p_selected jsonb,p_student uuid)
returns table(id text,revision text,node text,origin text,path_id text,version integer,source text,
  required boolean,unit_id text,step_id text,content_key text,rule_key text,current_version boolean,
  available boolean,title text,minutes integer)
language sql stable security invoker set search_path='' as $$
with selected as materialized (
  select c.id,a.revision,e.content,e.course_map,e.micro_basis,
    e.course_id is not null or a.enrolled
      or exists(select from private.platform_editions prior where prior.course_id=c.id) as frozen,
    (e.content#>>'{courses,id}'=c.id and e.content#>>'{courses,revision}'=e.revision
      and jsonb_typeof(e.content->'curriculum_coverages')='array'
      and jsonb_typeof(e.content->'paths')='array') is true as valid
  from jsonb_to_recordset(p_selected) a(id text,revision text,enrolled boolean)
  join public.courses c on c.id=a.id and (a.enrolled or c.revision=a.revision)
  left join private.platform_editions e on e.course_id=c.id and e.revision=a.revision
  where c.course_type='standard' and c.lifecycle='published' and not c.class_scoped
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
  where c.frozen and (not c.valid or exists(select from private.platform_editions a
    where (a.course_id,a.revision)=(c.id,c.revision) and a.micro_intake->'unverified'?pt.node)
    or exists(select from entries e where e.id=c.id and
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
    and (p.status='published' or (p.status='archived' and case when p_student is not null then private.edition_path(p_student,f.id,p.id,p.revision) else false end))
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
)
select r.id,r.revision,r.node,r.origin,r.path_id,r.version,r.source,r.required,r.unit_id,r.step_id,
  r.content_key,r.rule_key,r.current_version,
  r.current_version is true and r.content_key is not null and r.rule_key is not null,
  case when jsonb_typeof(f.path->'title')='string' then f.path->>'title' end,
  case when f.path->>'estimated_minutes' ~ '^[1-9][0-9]{0,8}$' then (f.path->>'estimated_minutes')::integer end
from requirements r left join frozen f on r.origin='edition' and f.id=r.id and f.revision=r.revision
  and f.node=r.node and f.path->>'id'=r.path_id
union all
select pt.id,pt.revision,pt.node,
  case when jsonb_typeof(c.content->'paths')='array' and x.node is null then 'empty' else 'unknown' end,
  null,null,null,false,null,null,null,null,false,false,null,null
from points pt join selected c on c.id=pt.id left join expected x on x.id=pt.id and x.node=pt.node
where c.frozen and (x.node is not null or not exists(select from frozen f where f.id=pt.id and f.node=pt.node))
union all
select l.id,l.revision,l.node,case when l.conflict then 'unknown' else 'legacy' end,
  null,null,null,false,null,null,null,null,false,false,null,null
from live_points l where l.conflict or not exists(select from requirements p where p.id=l.id and p.node=l.node)
$$;
revoke all on function private.platform_micro_requirements(jsonb,uuid) from public,anon,authenticated,service_role;

-- The learner's original signature and privileges are unchanged. Only
-- this entry point reads learner proofs and progress.
create or replace function public.issued_platform_micro(p_actor uuid,p_courses text[])
returns table(course_id text,course_revision text,point_id text,binding text,
  path_id text,path_revision integer,source_course_id text,required boolean,
  available boolean,started boolean,completed_at timestamptz,original_title text,estimated_minutes integer)
language sql stable security definer set search_path='' as $$
with selected as (
  select c.id,coalesce(a.revision,c.revision) revision,a.course_id is not null as enrolled
  from public.courses c
  left join private.platform_enrollments a on a.course_id=c.id and a.student_id=p_actor
  where c.id=any(p_courses) and c.course_type='standard' and c.lifecycle='published' and not c.class_scoped
    and exists(select from public.profiles where id=p_actor)
), requirements as (
  select * from private.platform_micro_requirements((select jsonb_agg(s) from selected s),p_actor)
)
  select r.id,r.revision,r.node,r.origin,r.path_id,r.version,r.source,r.required,
    bool_and(r.available),
    bool_or(a.earned is not null or (r.current_version is true and g.started_at is not null)),
    case when bool_and(a.earned is not null) then max(a.earned) end as earned_at,
    case when bool_and(a.earned is not null) and r.origin='edition' and r.required then max(r.title) end,
    case when bool_and(a.earned is not null) and r.origin='edition' and r.required then max(r.minutes) end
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
$$;

-- No teacher enrollment, attempt, answer or draft body enters this read.
create function public.teaching_platform_micro(p_actor uuid,p_course text,p_revision text)
returns table(point_id text,binding text,path_id text,path_revision integer,source_course_id text,
  required boolean,available boolean,title text)
language sql stable security definer set search_path='' as $$
  with selected as (
    select s.course_id id,s.revision,false as enrolled
    from public.course_authoring_scope(p_actor,p_course) s
    where s.course_id=p_course and s.revision=p_revision and s.author_user_id=p_actor
      and s.course_type='standard' and not s.class_scoped and s.lifecycle='published'
  )
  select r.node,r.origin,r.path_id,r.version,r.source,r.required,bool_and(r.available),max(r.title)
  from private.platform_micro_requirements((select jsonb_agg(s) from selected s),null) r
  group by r.node,r.origin,r.path_id,r.version,r.source,r.required
$$;
revoke all on function public.teaching_platform_micro(uuid,text,text) from public,anon,authenticated;
grant execute on function public.teaching_platform_micro(uuid,text,text) to service_role;
notify pgrst,'reload schema';
