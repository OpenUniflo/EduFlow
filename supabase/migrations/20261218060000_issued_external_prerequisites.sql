-- Pin incoming mandatory public prerequisites that are outside the issued
-- syllabus. Never extend a student's grant or insert a synthetic course node.
create table private.class_external_prerequisites (
  course_id text not null,
  revision int not null,
  target_id text not null,
  source_id text not null,
  primary key(course_id,revision,target_id,source_id),
  foreign key(course_id,revision) references public.class_course_editions(course_id,revision) on delete cascade
);
revoke all on private.class_external_prerequisites from public,anon,authenticated,service_role;

create function private.pin_class_external_prerequisites() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into private.class_external_prerequisites(course_id,revision,target_id,source_id)
  select new.course_id,new.revision,e.target_node_id,e.source_node_id
    from public.knowledge_node_revisions r
    join public.knowledge_edges e on e.target_node_id=r.node_id
    join public.knowledge_nodes n on n.id=e.source_node_id and n.scope='global'
    join public.class_course_editions v on v.course_id=new.course_id and v.revision=new.revision
    where r.id=new.node_revision_id and e.relation='prerequisite'
      and e.prerequisite_strength='hard' and e.lifecycle_status='active'
      and not exists(select from jsonb_array_elements(v.course_map->'chapters') ch,
        jsonb_array_elements(ch->'nodes') nd where nd->>'id'=e.source_node_id)
    on conflict do nothing;
  return new;
end $$;
revoke all on function private.pin_class_external_prerequisites() from public,anon,authenticated,service_role;
create trigger pin_class_external_prerequisites after insert on public.class_course_point_positions
  for each row execute function private.pin_class_external_prerequisites();

-- Even a removed or archived source cannot implicitly unlock a pinned edition.
-- Return only an already-visible target, not the external identity or title.
create function public.class_external_blocks(p_student uuid)
returns table(access_id uuid,node_id text)
language sql stable security definer set search_path='' as $$
  select distinct a.id,p.target_id
    from public.class_course_access a
    join private.class_external_prerequisites p using(course_id,revision)
    where a.student_id=p_student and not exists(
      select from public.user_knowledge_states s join public.knowledge_nodes n on n.id=s.node_id
      where s.user_id=a.student_id and s.node_id=p.source_id and n.scope='global' and n.status='active'
        and s.status in ('learned','practicing','mastered'));
$$;
revoke all on function public.class_external_blocks(uuid) from public,anon,authenticated;
grant execute on function public.class_external_blocks(uuid) to service_role;
notify pgrst,'reload schema';
