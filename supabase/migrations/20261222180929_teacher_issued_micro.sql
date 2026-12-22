-- Both readers compare the frozen version, content and assessment rules.
create view private.issued_micro_step_status as
  select f.*, coalesce(p.status='published' and p.mode='learn' and (
      (f.source_course_id is null and p.scope='global' and p.course_id is null)
      or (p.scope='course' and p.course_id=f.source_course_id and c.lifecycle='published' and not c.class_scoped))
       and p.knowledge_id=f.node_id and p.revision=f.path_revision
      and v.content_digest=f.content_digest and v.rule_digest=f.rule_digest,false) as available
  from private.class_micro_steps f
  join public.knowledge_nodes n on n.id=f.node_id and n.scope='global' and n.status='active'
  left join public.courses c on c.id=f.source_course_id
  left join public.micro_learning_paths p on p.id=f.path_id
  left join private.micro_step_versions v on v.path_id=f.path_id and v.unit_id=f.unit_id and v.step_id=f.step_id;
revoke all on private.issued_micro_step_status from public,anon,authenticated,service_role;

create or replace function public.class_issued_micro_progress(p_student uuid)
returns table(access_id uuid,node_id text,path_id text,path_revision integer,title text,
  required boolean,available boolean,started boolean,completed_at timestamptz,source_course_id text)
language sql stable security definer set search_path='' as $$
  select a.id,f.node_id,f.path_id,f.path_revision,f.title,f.required,
    bool_and(f.available),
    bool_or(e.time is not null or g.started_at is not null),
    case when bool_and(e.time is not null) then max(e.time) end,f.source_course_id
  from public.class_course_access a
  join public.teaching_class_members m on m.class_id=a.class_id and m.student_id=a.student_id
  join private.issued_micro_step_status f on f.course_id=a.course_id and f.revision=a.revision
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

-- The edition reader already verifies the selected class. Recheck ownership
-- here as well. There is no learner join and no progress in this result.
create function public.teacher_issued_micro(p_teacher uuid,p_class uuid,p_course text,p_revision integer)
returns table(node_id text,path_id text,path_revision integer,title text,required boolean,available boolean,source_course_id text)
language sql stable security definer set search_path='' as $$
  select f.node_id,f.path_id,f.path_revision,f.title,f.required,bool_and(f.available),f.source_course_id
  from private.issued_micro_step_status f
  join public.courses c on c.id=f.course_id and c.author_user_id=p_teacher
  join public.teaching_classes t on t.id=p_class and t.teacher_id=p_teacher
  where f.course_id=p_course and f.revision=p_revision and (
    exists(select from public.class_course_publications x where x.class_id=p_class and x.course_id=p_course and x.revision=p_revision)
    or exists(select from public.class_task_releases r where r.class_id=p_class and r.course_id=p_course and r.draft_revision=p_revision))
  group by f.node_id,f.path_id,f.path_revision,f.title,f.required,f.source_course_id
  order by f.node_id,f.path_id
$$;
revoke all on function public.teacher_issued_micro(uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.teacher_issued_micro(uuid,uuid,text,integer) to service_role;
notify pgrst,'reload schema';
