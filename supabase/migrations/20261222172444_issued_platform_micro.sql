-- Only new, explicitly scoped publications add course Micro. Previous rows stay global.
alter table private.class_micro_steps add column source_course_id text
  check (source_course_id is null or source_course_id=course_id);

create or replace function private.pin_class_micro_steps() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  approved jsonb;
  source_node text;
  expected integer;
begin
  select r.node_id,e.course_map->'courseMicro' into strict source_node,approved
    from public.knowledge_node_revisions r
    join public.class_course_editions e on (e.course_id,e.revision)=(new.course_id,new.revision)
    where r.id=new.node_revision_id;
  insert into private.class_micro_steps
    (course_id,revision,node_id,path_id,path_revision,title,required,unit_id,step_id,content_digest,rule_digest)
  select new.course_id,new.revision,n.id,p.id,p.revision,p.title,p.required,u.id,s.id,v.content_digest,v.rule_digest
    from public.knowledge_node_revisions r join public.knowledge_nodes n on n.id=r.node_id
    join public.micro_learning_paths p on p.knowledge_id=n.id
    join public.micro_units u on u.path_id=p.id and u.required
    join public.micro_steps s on s.unit_id=u.id
    left join private.micro_step_versions v on v.path_id=p.id and v.unit_id=u.id and v.step_id=s.id
    where r.id=new.node_revision_id and n.scope='global' and p.scope='global' and p.course_id is null
      and p.mode='learn' and p.status='published'
    on conflict do nothing;
  if approved is null then return new; end if;
  -- A frozen edition must never acquire a later platform path by inference.
  select count(*) into expected from jsonb_array_elements(approved) item
    where item->>'pointId'=source_node;
  insert into private.class_micro_steps
    (course_id,revision,node_id,path_id,path_revision,title,required,unit_id,step_id,content_digest,rule_digest,source_course_id)
  select new.course_id,new.revision,n.id,p.id,p.revision,p.title,p.required,u.id,s.id,v.content_digest,v.rule_digest,p.course_id
    from public.courses c
    join public.micro_learning_paths p on p.course_id=c.id and p.knowledge_id=source_node
    join public.knowledge_nodes n on n.id=p.knowledge_id and n.scope='global' and n.status='active'
    join public.micro_units u on u.path_id=p.id and u.required
    join public.micro_steps s on s.unit_id=u.id
    left join private.micro_step_versions v on v.path_id=p.id and v.unit_id=u.id and v.step_id=s.id
    join jsonb_array_elements(approved) item on item->>'pointId'=n.id and item->>'id'=p.id
      and (item->>'revision')::integer=p.revision
    where c.id=new.course_id and not c.class_scoped and c.course_type='standard' and c.lifecycle='published'
      and p.scope='course' and p.status='published' and p.mode='learn'
    on conflict do nothing;
  if expected<>(select count(distinct f.path_id) from private.class_micro_steps f
      where f.course_id=new.course_id and f.revision=new.revision and f.node_id=source_node
        and f.source_course_id=new.course_id) then
    raise serialization_failure using message='class_micro_revision_changed';
  end if;
  return new;
end $$;
revoke all on function private.pin_class_micro_steps() from public,anon,authenticated,service_role;
create function public.class_issued_micro_progress(p_student uuid)
returns table(access_id uuid,node_id text,path_id text,path_revision integer,title text,
  required boolean,available boolean,started boolean,completed_at timestamptz,source_course_id text)
language sql stable security definer set search_path='' as $$
  select a.id,f.node_id,f.path_id,f.path_revision,f.title,f.required,
    bool_and(coalesce(p.status='published' and p.mode='learn' and (
      (f.source_course_id is null and p.scope='global' and p.course_id is null)
      or (p.scope='course' and p.course_id=f.source_course_id and c.lifecycle='published' and not c.class_scoped))
       and p.knowledge_id=f.node_id and p.revision=f.path_revision
      and v.content_digest=f.content_digest and v.rule_digest=f.rule_digest,false)),
    bool_or(e.time is not null or g.started_at is not null),
    case when bool_and(e.time is not null) then max(e.time) end,f.source_course_id
  from public.class_course_access a
  join public.teaching_class_members m on m.class_id=a.class_id and m.student_id=a.student_id
  join private.class_micro_steps f on f.course_id=a.course_id and f.revision=a.revision
  join public.knowledge_nodes n on n.id=f.node_id and n.scope='global' and n.status='active'
  left join public.courses c on c.id=f.source_course_id
  left join public.micro_learning_paths p on p.id=f.path_id
  left join private.micro_step_versions v on v.path_id=f.path_id and v.unit_id=f.unit_id and v.step_id=f.step_id
  left join public.user_micro_path_progress g on g.user_id=a.student_id and g.path_id=f.path_id
  left join lateral (
    select min(t.occurred_at) as time from public.micro_step_attempts t
    join private.micro_revision_proofs proof on proof.attempt_id=t.id and proof.source_course_id is not distinct from f.source_course_id
      and proof.content_digest=f.content_digest and proof.rule_digest=f.rule_digest
    where t.user_id=a.student_id and t.knowledge_id=f.node_id and t.path_id=f.path_id
      and t.unit_id=f.unit_id and t.step_id=f.step_id and t.completion_accepted and t.action_run_id is null
      and t.path_revision<=f.path_revision
  ) e on true
  where a.student_id=p_student
  group by a.id,f.node_id,f.path_id,f.path_revision,f.title,f.required,f.source_course_id
  order by a.id,f.node_id,f.path_id
$$;
revoke all on function public.class_issued_micro_progress(uuid) from public,anon,authenticated;
grant execute on function public.class_issued_micro_progress(uuid) to service_role;

-- Keep the legacy projection limited to its original global scope.
create or replace function public.class_micro_progress(p_student uuid)
returns table(access_id uuid,node_id text,path_id text,path_revision integer,title text,
  required boolean,available boolean,started boolean,completed_at timestamptz)
language sql stable security definer set search_path='' as $$
  select m.access_id,m.node_id,m.path_id,m.path_revision,m.title,m.required,m.available,m.started,m.completed_at
  from public.class_issued_micro_progress(p_student) m where m.source_course_id is null
$$;
notify pgrst,'reload schema';
