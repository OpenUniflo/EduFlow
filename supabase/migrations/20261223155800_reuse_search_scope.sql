-- The picker uses the identical batched grant check as publication, before
-- pagination. Private titles still require an active maintenance grant.
create or replace function public.search_reusable_points(p_actor uuid,p_query text,p_offset integer)
returns table(id text,title text,current_revision_id text)
language sql stable security definer set search_path='' as $$
  with candidates as (
    select jsonb_agg(jsonb_build_object('node_id',n.id)) pins
      from public.knowledge_nodes n
      where n.status='active' and (n.scope='global' or n.owner_id=p_actor::text)
        and strpos(lower(n.title),lower(p_query))>0
  )
  select g.id,g.title,g.current_revision_id from candidates
  cross join lateral public.reusable_point_revisions(p_actor,pins,'draft') g
  order by g.title,g.id offset p_offset limit 31
$$;
