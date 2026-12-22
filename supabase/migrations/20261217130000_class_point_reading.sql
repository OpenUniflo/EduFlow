-- Explicit acknowledgement of an issued class reading. This is not a
-- knowledge state, a material position, a Micro step or a task submission.
create table public.class_point_readings (
  student_id uuid not null references public.profiles(id) on delete cascade,
  class_id uuid not null,
  course_id text not null,
  revision int not null,
  node_id text not null references public.knowledge_nodes(id),
  completed_at timestamptz not null default clock_timestamp(),
  primary key(student_id,class_id,course_id,revision,node_id),
  foreign key(class_id,course_id,revision) references public.class_course_publications(class_id,course_id,revision)
);
alter table public.class_point_readings enable row level security;
revoke all on public.class_point_readings from public,anon,authenticated;
grant select on public.class_point_readings to service_role;

create function public.complete_class_point_reading(p_actor uuid,p_access uuid,p_point text)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare
  access_row public.class_course_access;
  completed timestamptz;
begin
  select * into access_row from public.class_course_access
    where id=p_access and student_id=p_actor for share;
  if not found then raise insufficient_privilege; end if;
  if not exists(
    select 1 from public.class_course_editions e,
      jsonb_array_elements(e.course_map->'chapters') ch,
      jsonb_array_elements(ch->'nodes') nd
    where (e.course_id,e.revision)=(access_row.course_id,access_row.revision)
      and nd->>'id'=p_point and nd->'readingRequired'='true'::jsonb
      and btrim(nd->>'content')<>'' and not nd ? 'revisionId'
      and exists(select from public.knowledge_nodes n where n.id=p_point and n.scope='user'
        and n.status='active' and n.provenance @> jsonb_build_array(jsonb_build_object(
          'source','class-course','courseId',access_row.course_id)))
  ) then raise insufficient_privilege; end if;
  insert into public.class_point_readings(student_id,class_id,course_id,revision,node_id)
    values(p_actor,access_row.class_id,access_row.course_id,access_row.revision,p_point)
    on conflict do nothing;
  select completed_at into strict completed from public.class_point_readings
    where student_id=p_actor and node_id=p_point and (class_id,course_id,revision)=
      (access_row.class_id,access_row.course_id,access_row.revision);
  return completed;
end $$;
revoke all on function public.complete_class_point_reading(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.complete_class_point_reading(uuid,uuid,text) to service_role;
notify pgrst, 'reload schema';
