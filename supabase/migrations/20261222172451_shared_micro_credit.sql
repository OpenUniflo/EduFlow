-- Preserve only the exact course-local requirements already in effect at
-- cutover. This is not a map publication, nor a backfill of earlier evidence.
create view private.course_micro_signatures as
select p.course_id,p.knowledge_id,n.current_revision_id,p.id path_id,p.revision,
  sha256(convert_to(jsonb_agg(jsonb_build_array(u.id,u.position,s.id,s.position,
    encode(v.content_digest,'hex'),encode(v.rule_digest,'hex')) order by u.id,s.id)::text,'UTF8')) as signature
from public.micro_learning_paths p
join public.knowledge_nodes n on n.id=p.knowledge_id and n.status='active' and n.scope='global'
join public.courses c on c.id=p.course_id and c.lifecycle='published' and c.course_type='standard' and not c.class_scoped
left join public.micro_units u on u.path_id=p.id and u.required
left join public.micro_steps s on s.unit_id=u.id
left join private.micro_step_versions v on (v.path_id,v.unit_id,v.step_id)=(p.id,u.id,s.id)
where p.scope='course' and p.mode='learn' and p.required and p.status='published'
  and n.current_revision_id is not null
  and exists(select from public.curriculum_coverages cc where cc.course_id=p.course_id and cc.node_id=p.knowledge_id)
  and not exists(select from public.micro_learning_paths g where g.knowledge_id=p.knowledge_id
    and g.scope='global' and g.course_id is null and g.mode='learn' and g.status='published')
group by p.course_id,p.knowledge_id,n.current_revision_id,p.id,p.revision
having bool_and(v.content_digest is not null and v.rule_digest is not null);
revoke all on private.course_micro_signatures from public,anon,authenticated,service_role;

create table private.legacy_course_micro as
select s.* from private.course_micro_signatures s
where not exists(
  select from public.micro_learning_paths p
  where p.course_id=s.course_id and p.knowledge_id=s.knowledge_id and p.required
    and p.mode='learn' and p.status='published'
    and not exists(select from private.course_micro_signatures other where other.path_id=p.id)
);
alter table private.legacy_course_micro add primary key(course_id,knowledge_id,path_id);
revoke all on private.legacy_course_micro from public,anon,authenticated,service_role;

create function private.shared_micro_ready(student uuid, point text, course text) returns boolean
language sql stable security invoker set search_path='' as $$
  with required_paths as (
    select p.id,true as valid from public.micro_learning_paths p
    where p.knowledge_id=point and p.status='published' and p.mode='learn' and p.required
      and p.scope='global' and p.course_id is null
    union all
    select b.path_id,exists(select from private.course_micro_signatures s
       where s.path_id=b.path_id and s.course_id=b.course_id and s.knowledge_id=b.knowledge_id
         and s.current_revision_id=b.current_revision_id and s.revision=b.revision and s.signature=b.signature)
    from private.legacy_course_micro b where b.course_id=course and b.knowledge_id=point
      and not exists(select from public.micro_learning_paths g where g.knowledge_id=point
        and g.scope='global' and g.course_id is null and g.mode='learn' and g.status='published')
  )
  select count(*)>0 and bool_and(p.valid and coalesce(g.status='completed',false)
    and exists(select from public.micro_units u where u.path_id=p.id and u.required)
    and not exists(
      select from jsonb_array_elements(public.micro_progress_gaps(student,array[p.id])) gap
      where (gap->>'required')::boolean is distinct from false))
  from required_paths p
  left join public.user_micro_path_progress g on g.path_id=p.id and g.user_id=student
$$;
revoke all on function private.shared_micro_ready(uuid,text,text) from public,anon,authenticated,service_role;
-- Preserve the centralized write and all route, replay, assessment and version
-- checks. Private points keep their existing course-owned criteria.
do $policy$
declare
  completion text:=pg_get_functiondef('public.record_micro_step_completion_v2(uuid,text,text,text,text,text[],uuid)'::regprocedure);
  mastery text:=pg_get_functiondef('public.recompute_knowledge_mastery(uuid,text,text)'::regprocedure);
  before_credit text:='if required_learn_path then';
  before_mastery text:='if paths_ready and assignments_ready then';
begin
  if array_length(string_to_array(completion,before_credit),1)<>2 or
     array_length(string_to_array(mastery,before_mastery),1)<>2 then
    raise exception 'Unexpected Micro state policy';
  end if;
  execute replace(completion,before_credit,$guard$
      if exists(select from public.knowledge_nodes n where n.id=path_record.knowledge_id and n.scope='global') then
        -- Serialize completions on different paths of this point. The path lock
        -- above already covers replay on the same path.
        perform pg_advisory_xact_lock(hashtextextended(p_user_id::text||':shared:'||path_record.knowledge_id,1));
        required_learn_path:=private.shared_micro_ready(p_user_id,path_record.knowledge_id,path_record.course_id);
      end if;
      if required_learn_path then$guard$);
  execute replace(mastery,before_mastery,$guard$
  if paths_ready and assignments_ready and (
    not exists(select from public.knowledge_nodes n where n.id=p_node_id and n.scope='global')
    or private.shared_micro_ready(p_user_id,p_node_id,p_course_id)
  ) then$guard$);
end $policy$;
notify pgrst,'reload schema';
