-- Enforce the exact source revision for each position, including re-publication
-- after the global author advances the head. Historical editions stay untouched.
create function public.pin_class_point_reference() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  point jsonb;
  original public.knowledge_node_revisions;
  source_id text;
  requested text;
  shared boolean;
begin
  select ch->'nodes'->(new.position-1) into strict point
  from public.class_course_editions e, jsonb_array_elements(e.course_map->'chapters') ch
  where e.course_id=new.course_id and e.revision=new.revision and ch->>'id'=new.chapter_id;
  source_id:=point->>'id';
  requested:=point->>'revisionId';
  select scope='global' into strict shared from public.knowledge_nodes where id=source_id and status='active';
  if not shared then
    if requested is not null then raise insufficient_privilege; end if;
    return new;
  end if;
  select * into original from public.knowledge_node_revisions where id=requested and node_id=source_id;
  if not found or point->>'title' is distinct from original.title or (point->>'content') is null or
     (original.description<>'' and point->>'content'<>original.description and
      not starts_with(point->>'content',original.description||E'\n\n')) then
    raise invalid_parameter_value;
  end if;
  new.node_revision_id:=requested;
  return new;
end $$;
revoke all on function public.pin_class_point_reference() from public,anon,authenticated;
create trigger pin_class_point_reference before insert on public.class_course_point_positions
for each row execute function public.pin_class_point_reference();
