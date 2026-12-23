-- An assignment's historical identity outlives its current placement. Keep
-- operational links (coverage, dependencies, active actions) on live rows.
create table private.assignment_identities(
  course_id text references public.courses(id) on delete cascade,
  id text, primary key(course_id,id)
);
insert into private.assignment_identities select course_id,id from public.course_assignments;
create function private.remember_assignment() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into private.assignment_identities values(new.course_id,new.id) on conflict do nothing;
  return new;
end $$;
create trigger remember_assignment after insert on public.course_assignments
  for each row execute function private.remember_assignment();
alter table public.learning_attempts
  drop constraint learning_attempts_course_id_assignment_id_fkey,
  add constraint learning_attempts_assignment_identity foreign key(course_id,assignment_id)
  references private.assignment_identities(course_id,id) on delete cascade;
alter table public.performance_results
  drop constraint performance_results_course_id_assignment_id_fkey,
  add constraint performance_results_assignment_identity foreign key(course_id,assignment_id)
  references private.assignment_identities(course_id,id) on delete cascade;
alter table public.user_assignment_states
  drop constraint user_assignment_states_course_id_assignment_id_fkey,
  add constraint user_assignment_states_assignment_identity foreign key(course_id,assignment_id)
  references private.assignment_identities(course_id,id) on delete cascade;
alter table public.private_workflow_assignments
  drop constraint private_workflow_assignments_course_id_assignment_id_fkey,
  add constraint private_workflow_assignments_assignment_identity foreign key(course_id,assignment_id)
  references private.assignment_identities(course_id,id) on delete cascade;
alter table public.personal_learning_focus
  drop constraint personal_learning_focus_course_id_assignment_id_fkey,
  add constraint personal_learning_focus_assignment_identity foreign key(course_id,assignment_id)
  references private.assignment_identities(course_id,id) on delete cascade;

create table private.platform_editions(
  course_id text references public.courses(id) on delete restrict,
  revision text,
  course_map jsonb, content jsonb not null, review_tasks jsonb not null,
  published_at timestamptz not null default now(),
  primary key(course_id,revision)
);
create table private.platform_enrollments(
  student_id uuid references public.profiles(id) on delete cascade,
  course_id text, revision text not null,
  primary key(student_id,course_id),
  foreign key(course_id,revision) references private.platform_editions(course_id,revision)
);
alter table private.platform_editions enable row level security;
alter table private.platform_enrollments enable row level security;
alter table private.assignment_identities enable row level security;
revoke all on private.platform_editions,private.platform_enrollments,private.assignment_identities
  from public,anon,authenticated,service_role;

-- Freeze the exact post-validation rows, never an arbitrary client runtime.
-- The RPC below only returns these rows to server adapters, which apply
-- their existing allowlists. Evaluation terms remain in a separate column.
create function private.freeze_platform_edition(p_course text,p_map jsonb,p_tasks jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  current_course public.courses;
  payload jsonb;
begin
  select * into strict current_course from public.courses where id=p_course and not class_scoped
    and course_type='standard' and lifecycle='published' for update;
  if exists(select from private.platform_editions where course_id=p_course and revision=current_course.revision)
    then return; end if;
  select jsonb_build_object(
    'courses',to_jsonb(current_course),
    'course_curricula',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.course_curricula r where course_id=p_course),'[]'),
    'curriculum_chapters',coalesce((select jsonb_agg(to_jsonb(r) order by r.display_order,r.id) from public.curriculum_chapters r where course_id=p_course),'[]'),
    'curriculum_lessons',coalesce((select jsonb_agg(to_jsonb(r) order by r.display_order,r.id) from public.curriculum_lessons r where course_id=p_course),'[]'),
    'curriculum_coverages',coalesce((select jsonb_agg(to_jsonb(r) order by r.display_order,r.id) from public.curriculum_coverages r where course_id=p_course),'[]'),
    'curriculum_sequences',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.curriculum_sequences r where course_id=p_course),'[]'),
    'course_assignments',coalesce((select jsonb_agg(to_jsonb(r) order by r.display_order,r.id) from public.course_assignments r where course_id=p_course),'[]'),
    'assignment_coverages',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.assignment_coverages r where course_id=p_course),'[]'),
    'assignment_dependencies',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.assignment_dependencies r where course_id=p_course),'[]'),
    'chapter_outcomes',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.chapter_outcomes r where course_id=p_course),'[]'),
    'assignment_outcome_compositions',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.assignment_outcome_compositions r where course_id=p_course),'[]'),
    'final_projects',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.final_projects r where course_id=p_course),'[]'),
    'final_project_outcome_compositions',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.final_project_outcome_compositions r where course_id=p_course),'[]'),
    'materials',coalesce((select jsonb_agg(to_jsonb(r) order by r.display_order,r.id) from public.materials r where course_id=p_course),'[]'),
    'material_segments',coalesce((select jsonb_agg(to_jsonb(r) order by r.display_order,r.id) from public.material_segments r where course_id=p_course),'[]'),
    'material_knowledge_coverages',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.material_knowledge_coverages r where course_id=p_course),'[]'),
    'course_target_knowledge',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.course_target_knowledge r where course_id=p_course),'[]'),
    'paths',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('units',(
      select jsonb_agg(to_jsonb(u)||jsonb_build_object('steps',(
        select jsonb_agg(to_jsonb(s) order by s.position) from public.micro_steps s where s.unit_id=u.id
      )) order by u.position) from public.micro_units u where u.path_id=p.id
    )) order by p.id) from public.micro_learning_paths p where p.status='published' and p.class_edition is null
       and (p.course_id=p_course or (p.scope='global' and p.course_id is null and exists(
         select from public.curriculum_coverages c where c.course_id=p_course and c.node_id=p.knowledge_id)))),'[]')
  ) into payload;
  insert into private.platform_editions(course_id,revision,course_map,content,review_tasks)
    values(p_course,current_course.revision,p_map,payload,p_tasks);
end $$;

create function private.pin_platform_start() returns trigger
language plpgsql security definer set search_path='' as $$
declare target text;
begin
  if tg_table_name='user_micro_path_progress' then
    select course_id into target from public.micro_learning_paths where id=new.path_id and class_edition is null;
  else
    target:=new.course_id;
  end if;
  if target is null then return new; end if;
  perform from public.courses where id=target for share;
  insert into private.platform_enrollments
    select new.user_id,c.id,c.revision from public.courses c
    join private.platform_editions e on (e.course_id,e.revision)=(c.id,c.revision)
    where c.id=target and c.lifecycle='published'
    on conflict do nothing;
  return new;
end $$;
create trigger pin_platform_start after insert or update on public.user_assignment_states
  for each row execute function private.pin_platform_start();
create trigger pin_platform_start after insert or update on public.learning_attempts
  for each row execute function private.pin_platform_start();
create trigger pin_platform_start after insert or update on public.user_material_states
  for each row execute function private.pin_platform_start();
create trigger pin_platform_start after insert or update on public.user_micro_path_progress
  for each row execute function private.pin_platform_start();
create trigger pin_platform_start after insert or update on public.user_course_states
  for each row when (new.is_active) execute function private.pin_platform_start();

create function public.platform_course_editions(p_actor uuid,p_courses text[])
returns table(course_id text,revision text,course_map jsonb,content jsonb)
language sql stable security definer set search_path='' as $$
  select e.course_id,e.revision,e.course_map,e.content from public.courses c
  left join private.platform_enrollments a on a.course_id=c.id and a.student_id=p_actor
  join private.platform_editions e on e.course_id=c.id and e.revision=coalesce(a.revision,c.revision)
  where c.id=any(p_courses) and c.course_type='standard' and not c.class_scoped and c.lifecycle='published'
$$;
revoke all on function public.platform_course_editions(uuid,text[]) from public,anon,authenticated;
grant execute on function public.platform_course_editions(uuid,text[]) to service_role;

-- Course-local relationships are part of the edition only. The dry-run
-- readiness transaction must obey the very same boundary as the writer.
do $$
declare
  body text:=pg_get_functiondef('public.publish_course_authoring_draft_base(text,integer)'::regprocedure);
  first_pos int:=strpos(body,'  delete from knowledge_edges');
  last_pos int:=strpos(body,'  update courses set title=');
begin
  if first_pos=0 or last_pos<=first_pos then raise exception 'Unexpected publication function'; end if;
  execute left(body,first_pos-1)||'  next_revision := ''published-'' || gen_random_uuid()::text;'||chr(10)||substr(body,last_pos);
end $$;

-- Preserve the task projection as a writer internal to this transaction.
alter function public.publish_platform_tasks(text,integer,uuid,jsonb) rename to publish_task_projection;
revoke all on function public.publish_task_projection(text,integer,uuid,jsonb) from public,anon,authenticated,service_role;

create function public.publish_platform_tasks(p_course_id text,p_expected_revision integer,p_actor uuid,
  p_tasks jsonb,p_map jsonb default null,p_review_tasks jsonb default '[]')
returns table(revision text) language plpgsql security definer set search_path='' as $$
declare
  c public.courses;
  point jsonb;
  pin text;
  payload jsonb;
begin
  select d.payload into strict payload from public.course_authoring_drafts d
    where d.course_id=p_course_id and d.revision=p_expected_revision and d.author_user_id=p_actor for update;
  select * into strict c from public.courses where id=p_course_id for update;
  if c.course_type='standard' then
    if p_map is null or jsonb_typeof(p_map->'chapters') is distinct from 'array' then raise invalid_parameter_value; end if;
    -- Serialize against revocation. Re-resolve every source after locking.
    perform from private.point_reuse_rights g
      where g.revision_id in (select ref->>'revisionId' from jsonb_each(payload#>'{state,pointReferences}') t(id,ref))
      order by g.revision_id for share;
    for point in select nd from jsonb_array_elements(p_map->'chapters') ch,jsonb_array_elements(ch->'nodes') nd loop
      pin:=point->>'revisionId';
      if pin is not null then
        perform from public.knowledge_nodes n where n.id=point->>'id' for share;
        if not exists(select from public.reusable_point_revisions(p_actor,
          jsonb_build_array(jsonb_build_object('node_id',point->>'id','revision_id',pin)),'public'))
          or pin is distinct from payload#>>array['state','pointReferences',point->>'id','revisionId']
          then raise serialization_failure; end if;
      elsif exists(select from public.knowledge_nodes n where n.id=point->>'id')
        or not exists(select from jsonb_array_elements(payload#>'{state,addedKnowledgeCandidates}') candidate where candidate->>'id'=point->>'id')
        then raise serialization_failure;
      end if;
    end loop;
    if c.lifecycle='published' then
      perform private.freeze_platform_edition(c.id,null,'[]');
      insert into private.platform_enrollments
        select prev.user_id,c.id,c.revision from (
          select user_id from public.user_assignment_states where course_id=c.id
          union select user_id from public.learning_attempts where course_id=c.id
          union select user_id from public.user_course_states where course_id=c.id and is_active
          union select user_id from public.user_material_states where course_id=c.id
          union select x.user_id from public.user_micro_path_progress x join public.micro_learning_paths p on p.id=x.path_id
            where p.course_id=c.id and p.class_edition is null
        ) prev on conflict do nothing;
    end if;
  end if;
  select r.revision into strict revision from public.publish_task_projection(p_course_id,p_expected_revision,p_actor,p_tasks) r;
  if c.course_type='standard' then
    -- Bind newly created points to the actual inserted revision too.
    select jsonb_set(p_map,'{chapters}',jsonb_agg(jsonb_set(ch,'{nodes}',(
      select jsonb_agg(nd||jsonb_build_object('revisionId',coalesce(nd->>'revisionId',n.current_revision_id)) order by i)
      from jsonb_array_elements(ch->'nodes') with ordinality x(nd,i)
      join public.knowledge_nodes n on n.id=nd->>'id' and n.status='active' and n.scope='global'
    )) order by j)) into p_map from jsonb_array_elements(p_map->'chapters') with ordinality y(ch,j);
    perform private.freeze_platform_edition(c.id,p_map,p_review_tasks);
  end if;
  return next;
end $$;
revoke all on function public.publish_platform_tasks(text,integer,uuid,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.publish_platform_tasks(text,integer,uuid,jsonb,jsonb,jsonb) to service_role;
revoke all on function private.freeze_platform_edition(text,jsonb,jsonb),private.pin_platform_start(),private.remember_assignment()
  from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
