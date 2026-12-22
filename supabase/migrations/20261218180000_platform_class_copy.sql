-- Platform drafts have a published base. Their class-only candidates become
-- private nodes at issue time, after bind_class_course_nodes has run.
create function private.record_platform_class_copies() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  item jsonb;
  origin text;
  rev text;
  saved text;
  current_id text;
begin
  for item in
    select candidate from public.course_authoring_drafts d
      join public.courses c on c.id=d.course_id and not c.class_scoped
        and c.author_user_id=d.author_user_id,
      jsonb_array_elements(d.payload#>'{state,addedKnowledgeCandidates}') candidate
    where d.course_id=new.course_id and d.revision=new.revision and exists(
      select from jsonb_array_elements(new.course_map->'chapters') ch,
        jsonb_array_elements(ch->'nodes') nd where nd->>'id'=candidate->>'id')
  loop
    select revision_id into saved from private.class_point_copy_sources where node_id=item->>'id';
    if saved is null and not item ? 'copiedFrom' then continue; end if;
    origin:=item#>>'{copiedFrom,nodeId}';
    rev:=item#>>'{copiedFrom,revisionId}';
    select n.current_revision_id into current_id from public.knowledge_nodes n
      join public.knowledge_node_revisions r on r.node_id=n.id and r.id=rev
      where n.id=origin and n.scope='global' and n.status='active' for share of n;
    if not found or rev is distinct from coalesce(saved,current_id) then raise insufficient_privilege; end if;
    if saved is null then
      insert into private.class_point_copy_sources(node_id,revision_id) values(item->>'id',rev);
    end if;
  end loop;
  return new;
end $$;
revoke all on function private.record_platform_class_copies() from public,anon,authenticated,service_role;
create trigger record_platform_class_copies after insert on public.class_course_editions
  for each row execute function private.record_platform_class_copies();

-- Public publication must not silently reuse a private class identity.
create function private.guard_public_class_point() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from public.courses c, public.knowledge_nodes n
    where c.id=new.course_id and c.course_type='standard' and not c.class_scoped
      and n.id=new.node_id and n.scope='user' and n.provenance @> '[{"source":"class-course"}]'::jsonb)
    then raise insufficient_privilege; end if;
  return new;
end $$;
revoke all on function private.guard_public_class_point() from public,anon,authenticated,service_role;
create trigger guard_public_class_point before insert or update of course_id,node_id on public.curriculum_coverages
  for each row execute function private.guard_public_class_point();
