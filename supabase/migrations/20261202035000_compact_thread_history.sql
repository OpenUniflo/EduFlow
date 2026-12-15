-- History eligibility consumes only this subset. Resume always reads the full admission snapshot.
create function workflow_private.compact_history_snapshot(s jsonb) returns jsonb
language sql immutable strict set search_path='' as $$
 select jsonb_build_object('environment_ref',s->'environment_ref','compile_fingerprint',s->'compile_fingerprint',
   'registry_snapshot',(select coalesce(jsonb_object_agg(key,value),'{}'::jsonb)
   from jsonb_each(coalesce(nullif(s->'registry_snapshot','null'::jsonb),'{}'::jsonb))
   where key in ('nodes','workflowReferences','dependencyManifest','variables','configurationRevision','variableEnvironment','variableEnvironmentId')))
$$;
create table workflow_private.thread_history_admission (
 thread_id uuid primary key references public.workflow_execution_threads(thread_id) on delete cascade,
 admission jsonb not null
);
revoke all on workflow_private.thread_history_admission from public,anon,authenticated;
create function workflow_private.project_thread_history_admission() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into workflow_private.thread_history_admission values (new.thread_id,workflow_private.compact_history_snapshot(new.snapshot))
 on conflict(thread_id) do update set admission=excluded.admission;
 return null;
end $$;
revoke all on function workflow_private.project_thread_history_admission(),workflow_private.compact_history_snapshot(jsonb) from public,anon,authenticated;
create trigger project_thread_history_admission after insert or update of snapshot on public.workflow_execution_threads
 for each row execute function workflow_private.project_thread_history_admission();
insert into workflow_private.thread_history_admission
 select thread_id,workflow_private.compact_history_snapshot(snapshot) from public.workflow_execution_threads;
create or replace function workflow_private.thread_history_page(p_owner uuid,p_workflow text) returns jsonb
language sql stable security definer set search_path='' as $$
with page as (
 select t.thread_id,t.owner_user_id,t.workflow_id,t.revision,t.status,t.current_run_id,t.checkpoint_id,t.state,
        t.state_version,t.node_executions,t.tool_calls,t.compute_ms,t.interrupts,t.wait_expires_at,t.created_at,
        t.updated_at,t.last_error,t.round_number,t.parent_thread_id,t.parent_checkpoint_id,t.last_run_succeeded
 from public.workflow_execution_threads t
 where t.owner_user_id=p_owner and t.workflow_id=p_workflow and t.updated_at>now()-interval '7 days'
 order by t.updated_at desc limit 40
)
select coalesce(jsonb_agg(jsonb_build_object(
 'thread',to_jsonb(t)||jsonb_build_object('snapshot',s.admission),
 'archived',coalesce(h.archived,true),
 'definition',case when t.status not in ('waiting','active') then v.definition end,
 'run',jsonb_build_object('status',r.status)) order by t.updated_at desc),'[]'::jsonb)
from page t join workflow_private.thread_history_admission s using(thread_id)
left join public.workflow_revisions v on (v.owner_user_id,v.workflow_id,v.revision)=(t.owner_user_id,t.workflow_id,t.revision)
left join public.workflow_v2_definitions h on (h.owner_user_id,h.workflow_id)=(t.owner_user_id,t.workflow_id)
left join public.workflow_live_runs r on r.owner_user_id=t.owner_user_id and r.run_id=t.current_run_id
$$;

create view public.workflow_live_run_summaries with (security_invoker=true) as
select owner_user_id,variable_environment_id,run_id,thread_id,resume_of_run_id,continuation_run_id,workflow_id,revision,mode,verification,status,launch_context,definition_hash,semantic_hash,compile_fingerprint,environment_ref,environment_revision,operation,policy_version,output,raw_state,error,created_at,started_at,finished_at,cancel_requested_at,last_seq,input,
 jsonb_build_object('variableEnvironment',registry_snapshot->'variableEnvironment',
                    'workflowReferences',registry_snapshot->'workflowReferences') as registry_snapshot
from public.workflow_live_runs;
revoke all on public.workflow_live_run_summaries from public,anon,authenticated;
grant select on public.workflow_live_run_summaries to authenticated,service_role;
notify pgrst,'reload schema';
