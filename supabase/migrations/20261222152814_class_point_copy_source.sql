-- Keep a copy's origin for audit, never as an edge, ACL or learning evidence.
create table private.class_point_copy_sources(
  node_id text primary key references public.knowledge_nodes(id) on delete cascade,
  revision_id text not null references public.knowledge_node_revisions(id),
  copied_at timestamptz not null default now()
);
revoke all on private.class_point_copy_sources from public,anon,authenticated,service_role;

-- Runs after save_class_draft_points in the same transaction. The first copy
-- must match a locked reference or the explicitly reviewed current revision.
create function private.verify_class_point_copy_sources() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  item jsonb;
  source_id text;
  revision text;
  saved text;
  current_id text;
  prior text;
begin
  if new.payload->>'classPointVersion' is distinct from '1' then return new; end if;
  for item in select value from jsonb_array_elements(new.payload#>'{state,addedKnowledgeCandidates}') loop
    source_id:=item#>>'{copiedFrom,nodeId}';
    revision:=item#>>'{copiedFrom,revisionId}';
    select revision_id into saved from private.class_point_copy_sources where node_id=item->>'id';
    if saved is null and not item ? 'copiedFrom' then continue; end if;
    if source_id is null or revision is null or (saved is not null and saved<>revision)
      then raise insufficient_privilege; end if;
    select n.current_revision_id into current_id from public.knowledge_nodes n
      join public.knowledge_node_revisions v on n.id=v.node_id and v.id=revision
      where n.id=source_id and n.scope='global' and n.status='active' for share of n;
    if not found then raise insufficient_privilege; end if;
    if saved is null then
      prior:=case when tg_op='UPDATE' then old.payload#>>array['state','pointReferences',source_id,'revisionId'] end;
      if revision is distinct from prior and revision is distinct from current_id then raise insufficient_privilege; end if;
      insert into private.class_point_copy_sources(node_id,revision_id) values(item->>'id',revision);
    end if;
  end loop;
  return new;
end $$;
revoke all on function private.verify_class_point_copy_sources() from public,anon,authenticated,service_role;
create trigger verify_class_point_copy_sources after insert or update of payload on public.course_authoring_drafts
for each row execute function private.verify_class_point_copy_sources();

create function private.check_class_copy_release() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from public.knowledge_node_revisions v
    join private.class_point_copy_sources s on s.node_id=v.node_id
    join public.knowledge_node_revisions original on original.id=s.revision_id
    join public.knowledge_nodes n on n.id=original.node_id
    where v.id=new.node_revision_id and (n.scope<>'global' or n.status<>'active'))
  then raise insufficient_privilege; end if;
  return new;
end $$;
revoke all on function private.check_class_copy_release() from public,anon,authenticated,service_role;
create trigger verify_class_copy_release before insert on public.class_course_point_positions
for each row execute function private.check_class_copy_release();
