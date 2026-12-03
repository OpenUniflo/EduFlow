create function workflow_private.notify_workflow_queue() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 perform pg_catalog.pg_notify('eduflow_workflow_ready','');
 return null;
end
$$;
revoke all on function workflow_private.notify_workflow_queue() from public,anon,authenticated;
create trigger workflow_queue_wake after insert or update of status on public.workflow_live_runs
for each row when (new.status='queued') execute function workflow_private.notify_workflow_queue();
