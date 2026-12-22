-- Freeze standalone Learn steps on the first publication of a shared position.
-- No retroactive inference for editions that predate verified step snapshots.
create table private.class_micro_steps (
  course_id text not null,
  revision integer not null,
  node_id text not null,
  path_id text not null,
  path_revision integer not null,
  title text not null,
  required boolean not null,
  unit_id text not null,
  step_id text not null,
  content_digest bytea,
  rule_digest bytea,
  primary key(course_id,revision,node_id,path_id,unit_id,step_id),
  foreign key(course_id,revision) references public.class_course_editions(course_id,revision) on delete cascade
);
revoke all on private.class_micro_steps from public,anon,authenticated,service_role;

create function private.pin_class_micro_steps() returns trigger
language plpgsql security definer set search_path='' as $$
begin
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
  return new;
end $$;
revoke all on function private.pin_class_micro_steps() from public,anon,authenticated,service_role;
create trigger pin_class_micro_steps after insert on public.class_course_point_positions
  for each row execute function private.pin_class_micro_steps();

-- Keep proof internals private. Reuse only actual accepted attempts with the
-- same student, global path, point, unit, step, content and requirements.
create function public.class_micro_progress(p_student uuid)
returns table(access_id uuid,node_id text,path_id text,path_revision integer,title text,
  required boolean,available boolean,started boolean,completed_at timestamptz)
language sql stable security definer set search_path='' as $$
  select a.id,f.node_id,f.path_id,f.path_revision,f.title,f.required,
    bool_and(coalesce(p.status='published' and p.mode='learn' and p.scope='global'
      and p.course_id is null and p.knowledge_id=f.node_id and p.revision=f.path_revision
      and v.content_digest=f.content_digest and v.rule_digest=f.rule_digest,false)),
    bool_or(e.time is not null or g.started_at is not null),
    case when bool_and(e.time is not null) then max(e.time) end
  from public.class_course_access a
  join public.teaching_class_members m on m.class_id=a.class_id and m.student_id=a.student_id
  join private.class_micro_steps f on f.course_id=a.course_id and f.revision=a.revision
  join public.knowledge_nodes n on n.id=f.node_id and n.scope='global' and n.status='active'
  left join public.micro_learning_paths p on p.id=f.path_id
  left join private.micro_step_versions v on v.path_id=f.path_id and v.unit_id=f.unit_id and v.step_id=f.step_id
  left join public.user_micro_path_progress g on g.user_id=a.student_id and g.path_id=f.path_id
  left join lateral (
    select min(t.occurred_at) as time from public.micro_step_attempts t
    join private.micro_revision_proofs proof on proof.attempt_id=t.id and proof.source_course_id is null
      and proof.content_digest=f.content_digest and proof.rule_digest=f.rule_digest
    where t.user_id=a.student_id and t.knowledge_id=f.node_id and t.path_id=f.path_id
      and t.unit_id=f.unit_id and t.step_id=f.step_id and t.completion_accepted and t.action_run_id is null
      and t.path_revision<=f.path_revision
  ) e on true
  where a.student_id=p_student
  group by a.id,f.node_id,f.path_id,f.path_revision,f.title,f.required
  order by a.id,f.node_id,f.path_id
$$;
revoke all on function public.class_micro_progress(uuid) from public,anon,authenticated;
grant execute on function public.class_micro_progress(uuid) to service_role;
notify pgrst,'reload schema';
