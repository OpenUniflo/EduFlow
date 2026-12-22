-- Course reading access is independent of a student's task deliveries.
create table public.class_course_access (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null,
  student_id uuid not null,
  course_id text not null,
  revision int not null,
  granted_at timestamptz not null default now(),
  foreign key (class_id, student_id) references public.teaching_class_members(class_id,student_id) on delete cascade,
  foreign key (course_id,revision) references public.class_course_editions(course_id,revision),
  unique (class_id,student_id,course_id,revision)
);
create index class_course_access_student on public.class_course_access(student_id,class_id);
create index class_course_access_edition on public.class_course_access(course_id,revision);
alter table public.class_course_access enable row level security;
revoke all on public.class_course_access from public, anon, authenticated;
grant select,insert on public.class_course_access to service_role;

-- Retain point identities in chapter order without copying graph or learner facts.
create table public.class_course_point_positions (
  course_id text not null,
  revision int not null,
  chapter_id text not null,
  position int not null check(position > 0),
  node_revision_id text not null references public.knowledge_node_revisions(id),
  primary key (course_id,revision,chapter_id,position),
  foreign key (course_id,revision) references public.class_course_editions(course_id,revision)
);
create index class_point_revision on public.class_course_point_positions(node_revision_id);
alter table public.class_course_point_positions enable row level security;
revoke all on public.class_course_point_positions from public,anon,authenticated;
grant select,insert on public.class_course_point_positions to service_role;

create function public.publish_class_course(
  p_actor uuid,p_class uuid,p_course text,p_revision int,p_map jsonb,p_tasks jsonb,
  p_mode text,p_expected_members uuid[],p_request uuid,p_expected jsonb
) returns void language plpgsql security invoker set search_path='' as $$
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
    where btrim(coalesce(nd->>'content','')) <> '' or jsonb_array_length(nd->'materials') > 0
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
          n.provenance @> jsonb_build_array(jsonb_build_object('source','class-course','courseId',p_course))))
      for share of n;
    if pinned is null then raise insufficient_privilege; end if;
    insert into public.class_course_point_positions(course_id,revision,chapter_id,position,node_revision_id)
      values(p_course,p_revision,item.chapter_id,item.pos,pinned) on conflict do nothing;
  end loop;
  insert into public.class_course_access(class_id,student_id,course_id,revision)
    select p_class,m.student_id,p_course,p_revision from public.teaching_class_members m
      where m.class_id=p_class and m.student_id=any(p_expected_members)
    on conflict do nothing;
end $$;
revoke all on function public.publish_class_course(uuid,uuid,text,int,jsonb,jsonb,text,uuid[],uuid,jsonb) from public,anon,authenticated;
grant execute on function public.publish_class_course(uuid,uuid,text,int,jsonb,jsonb,text,uuid[],uuid,jsonb) to service_role;
