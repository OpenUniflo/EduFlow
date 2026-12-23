-- Reuse is distinct from read access. Record the revision made public by
-- the trusted library writer, not every revision a service role can read.
create table private.point_reuse_rights (
  revision_id text primary key references public.knowledge_node_revisions(id) on delete cascade,
  allow_class boolean not null default true,
  allow_public boolean not null default true,
  expires_at timestamptz,
  revoked_at timestamptz
);
alter table private.point_reuse_rights enable row level security;
revoke all on private.point_reuse_rights from public, anon, authenticated, service_role;

-- The pre-existing public library was reusable. Keep its current editions
-- and demonstrably pinned class versions. Never import arbitrary older rows.
insert into private.point_reuse_rights(revision_id)
select r.id from public.knowledge_nodes n join public.knowledge_node_revisions r on n.id=r.node_id
where n.scope='global' and n.status='active'
and (r.id=n.current_revision_id or exists (
  select from public.class_course_point_positions p where p.node_revision_id=r.id));

-- Writers insert the node and its revision in either order. Revalidate at
-- commit. A withdrawn/limited license is never reset by republishing.
create function private.track_library_publication() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into private.point_reuse_rights(revision_id)
    select r.id from public.knowledge_nodes n
    join public.knowledge_node_revisions r on r.id=n.current_revision_id and r.node_id=n.id
    where n.id=new.id and n.scope='global' and n.status='active'
      and not (n.provenance @> '[{"source":"class-course"}]'::jsonb)
    on conflict do nothing;
  return null;
end $$;
revoke all on function private.track_library_publication() from public, anon, authenticated, service_role;
create constraint trigger track_library_publication after insert or update of current_revision_id,status,scope
  on public.knowledge_nodes deferrable initially deferred
  for each row execute function private.track_library_publication();

-- p_points is supplied by the server after pin validation. The function
-- itself checks both identities, active role, maintenance and source rights.
-- No grant to another private author is inferred from a class membership.
create function public.reusable_point_revisions(p_actor uuid, p_points jsonb, p_audience text)
returns table(id text,title text,description text,current_revision_id text,revision_id text,authored boolean)
language sql stable security definer set search_path='' as $$
  select n.id,r.title,r.description,n.current_revision_id,r.id,n.scope='user'
  from jsonb_to_recordset(p_points) as req(node_id text, revision_id text)
  join public.knowledge_nodes n on n.id=req.node_id and n.status='active'
  join public.knowledge_node_revisions r on r.node_id=n.id and r.id=coalesce(req.revision_id,n.current_revision_id)
  join public.profiles u on u.id=p_actor and u.role in ('teacher','admin')
  left join private.class_point_copy_sources s on s.node_id=n.id
  left join private.point_reuse_rights g on g.revision_id=coalesce(s.revision_id,r.id)
  where p_audience in ('draft','class','public') and (
    (n.scope='global' and s.node_id is null)
    or (n.scope='user' and n.owner_id=p_actor::text and p_audience<>'public'
      and exists(select from public.courses c where c.author_user_id=p_actor and c.lifecycle<>'archived'
        and n.provenance @> jsonb_build_array(jsonb_build_object('source','class-course','courseId',c.id))))
  ) and (
    (n.scope='user' and s.node_id is null)
    or (g.revoked_at is null and (g.expires_at is null or g.expires_at>statement_timestamp())
      and case p_audience when 'public' then g.allow_public when 'class' then g.allow_class
        else g.allow_class or g.allow_public end)
  )
$$;
revoke all on function public.reusable_point_revisions(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.reusable_point_revisions(uuid,jsonb,text) to service_role;
notify pgrst,'reload schema';
