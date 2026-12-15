-- Same RLS and current-revision semantics as the document API, without loading editor layouts.
create view public.workflow_library_summaries with (security_invoker=true) as
select h.owner_user_id,h.workflow_id,h.current_revision,h.archived,h.provenance,h.updated_at,
       r.definition->>'name' as name,r.definition->>'description' as description,
       jsonb_array_length(r.definition->'nodes') as node_count
from public.workflow_v2_definitions h join public.workflow_revisions r
  on (r.owner_user_id,r.workflow_id,r.revision)=(h.owner_user_id,h.workflow_id,h.current_revision);
revoke all on public.workflow_library_summaries from public,anon,authenticated;
grant select on public.workflow_library_summaries to authenticated,service_role;

-- Worker-only projection. Reuse the existing worker authority with an explicit owner on every join.
create function workflow_private.thread_history_page(p_owner uuid,p_workflow text) returns jsonb
language sql stable security definer set search_path='' as $$
with page as (
 select t.* from public.workflow_execution_threads t
 where t.owner_user_id=p_owner and t.workflow_id=p_workflow and t.updated_at>now()-interval '7 days'
 order by t.updated_at desc limit 40
)
select coalesce(jsonb_agg(jsonb_build_object(
  'thread',to_jsonb(t)-'launch_context',
  'archived',coalesce(h.archived,true),
  'definition',case when t.status not in ('waiting','active') then v.definition end,
  'run',jsonb_build_object('status',r.status)
) order by t.updated_at desc),'[]'::jsonb)
from page t left join public.workflow_revisions v
 on (v.owner_user_id,v.workflow_id,v.revision)=(t.owner_user_id,t.workflow_id,t.revision)
left join public.workflow_v2_definitions h on (h.owner_user_id,h.workflow_id)=(t.owner_user_id,t.workflow_id)
left join public.workflow_live_runs r on r.owner_user_id=t.owner_user_id and r.run_id=t.current_run_id
$$;
revoke all on function workflow_private.thread_history_page(uuid,text) from public,anon,authenticated;
grant execute on function workflow_private.thread_history_page(uuid,text) to workflow_worker;
notify pgrst,'reload schema';
